import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Job, Queue } from 'bull';
import { ISendMailOptions } from '@nestjs-modules/mailer';
import { MailSendResult, MailTransportService } from './mail-transport.service';
import { toQueuedMail } from './queued-mail';
import { within } from '../core/utils/within.util';

/**
 * Retries back off from 1 minute and double each time (1, 2, 4 ... 512 minutes): about 17 hours in
 * all, so mail survives a mail-server outage overnight. Failed jobs are kept so the Settings page
 * can count them and send them again.
 */
export const EMAIL_JOB_OPTIONS = {
    attempts: 11,
    backoff: { type: 'exponential', delay: 60_000 },
    removeOnComplete: 100,
    removeOnFail: 500,
};

const DELIVERY_POLL_MS = 250;

/** How long adding a job may take before the caller is answered without knowing the outcome. */
export const QUEUE_COMMAND_TIMEOUT_MS = 5_000;

/** A message the caller may ask to send again: while the queue holds `jobId`, it is not sent twice. */
export type TrackedMail = ISendMailOptions & { jobId?: string };

/** What is known about one message. `pending` = not delivered yet, but the queue still holds it. */
export interface MailDelivery {
    delivered: boolean;
    pending?: boolean;
    error?: string;
}

/** How a tracked message ended, for good. */
export type MailOutcome = Pick<MailDelivery, 'delivered' | 'error'>;

/** A completed job that was skipped (mail switched off) did not deliver anything. */
const completedOutcome = (result?: { skipped?: boolean; reason?: string }): MailOutcome =>
    result?.skipped ? { delivered: false, error: result.reason } : { delivered: true };

/**
 * Single entry point for every outgoing email in the application.
 *
 * Delivery is hybrid: when Redis is up the message is handed to the `emails`
 * Bull queue (retries with exponential backoff, survives a restart); when it is
 * not, the message is sent inline so notifications still work on a Redis-less
 * deployment or during a Redis outage. Callers never wait on a silent Redis and never see a throw —
 * email is a side effect of a business action and must not fail it.
 */
@Injectable()
export class MailDispatchService {
    private readonly logger = new Logger(MailDispatchService.name);
    private readonly queueEnabled: boolean;
    /** Job ids the queue holds, or may still receive once Redis answers again. */
    private readonly held = new Set<string>();
    private readonly settledListeners: Array<(jobId: string, outcome: MailOutcome) => void> = [];

    constructor(
        private readonly transport: MailTransportService,
        @Optional()
        @InjectQueue('emails')
        private readonly emailQueue?: Queue,
    ) {
        this.queueEnabled = !!this.emailQueue;
        this.logger.log(
            this.queueEnabled
                ? 'Email dispatch using Bull queue (asynchronous with retry)'
                : 'Bull queue unavailable - email dispatch is synchronous',
        );
        // A retry can finish long after `deliver` stopped watching.
        this.emailQueue?.on('completed', (job: Job, result) => this.settle(String(job.id), completedOutcome(result)));
        this.emailQueue?.on('failed', (job: Job, error: Error) => void this.settleIfGivenUp(job, error));
    }

    /** Called once a tracked message (one with a `jobId`) has been delivered or given up on. */
    onSettled(listener: (jobId: string, outcome: MailOutcome) => void): void {
        this.settledListeners.push(listener);
    }

    private settle(jobId: string, outcome: MailOutcome): void {
        this.held.delete(jobId);
        for (const listener of this.settledListeners) listener(jobId, outcome);
    }

    /** `failed` fires for every attempt; only a job with no retry left is finished. A stalled job Redis no longer has arrives empty. */
    private async settleIfGivenUp(job: Job, error: Error): Promise<void> {
        try {
            if (job && (await job.isFailed())) this.settle(String(job.id), { delivered: false, error: error.message });
        } catch (failure) {
            this.logger.warn(`Could not read email job ${job.id}: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
    }

    /**
     * Queues or sends a message. Resolves to `{ queued: true }` when the queue took it, or will once
     * Redis answers — delivery has not happened yet at that point.
     */
    async send(options: ISendMailOptions): Promise<MailSendResult & { queued?: boolean }> {
        if ((await this.enqueue(options)) === 'direct') return this.transport.send(options);
        return { success: true, queued: true };
    }

    /**
     * For callers that must record whether a message really went out. Messages are queued as with
     * `send`, then watched until their first attempt ends or `waitMs` passes, whatever Redis does.
     * Results follow the order of `messages`; a `pending` one is not finished yet.
     */
    async deliver(messages: TrackedMail[], waitMs: number): Promise<MailDelivery[]> {
        const deadline = Date.now() + waitMs;
        // Added together, so a silent Redis costs one timeout and not one per recipient.
        const queued = await Promise.all(messages.map(({ jobId, ...options }) => this.enqueue(options, jobId)));
        const results: (MailDelivery | Promise<MailDelivery>)[] = [];
        for (const [i, job] of queued.entries()) {
            const { jobId, ...options } = messages[i];
            if (job === 'unconfirmed') results.push({ delivered: false, pending: true });
            // One at a time: each direct send opens its own SMTP connection.
            else if (job === 'direct') results.push(await this.sendBy(options, deadline, jobId));
            else results.push(this.firstAttempt(job, deadline));
        }
        return Promise.all(results);
    }

    private async sendBy(options: ISendMailOptions, deadline: number, jobId?: string): Promise<MailDelivery> {
        const sending = this.sendWithoutQueue(options);
        const sent = await within(sending, deadline - Date.now());
        if (sent) return sent;
        // The caller records this one as waiting, so it has to hear how it ends.
        if (jobId) void sending.then((outcome) => this.settle(jobId, outcome));
        return { delivered: false, pending: true };
    }

    private async sendWithoutQueue(options: ISendMailOptions): Promise<MailOutcome> {
        const sent = await this.transport.send(options);
        return { delivered: sent.success, error: sent.error };
    }

    /**
     * The queued job; `direct` when the message has to be sent without the queue; `unconfirmed` when
     * Redis has not answered and may still take the job, so sending it now could send it twice.
     */
    private async enqueue(options: ISendMailOptions, jobId?: string): Promise<Job | 'direct' | 'unconfirmed'> {
        if (!this.queueEnabled) return 'direct';
        const alreadyHeld = !!jobId && this.held.has(jobId);
        const withoutQueue = alreadyHeld ? 'unconfirmed' : 'direct';
        // While the client reconnects a command only waits in its buffer, for minutes.
        const status = this.emailQueue!.client?.status;
        if (status && status !== 'ready') return withoutQueue;

        const adding = this.addJob(options, jobId);
        const job = await within(adding, QUEUE_COMMAND_TIMEOUT_MS);
        if (job === null) return withoutQueue;
        if (jobId) this.held.add(jobId);
        if (job) return job;

        this.logger.warn('Redis did not answer while queuing an email; it is queued when Redis is back');
        if (!alreadyHeld) {
            void adding.then(async (late) => {
                if (late) return;
                // The client gave up on the command: send directly rather than dropping the message.
                if (jobId) this.held.delete(jobId);
                const outcome = await this.sendWithoutQueue(options);
                if (jobId) this.settle(jobId, outcome);
            });
        }
        return 'unconfirmed';
    }

    /** Null when the queue refused. A `jobId` still waiting in the queue is returned, not added again. */
    private async addJob(options: ISendMailOptions, jobId?: string): Promise<Job | null> {
        try {
            const earlier = jobId ? await this.emailQueue!.getJob(jobId) : null;
            if (earlier) {
                const state = await earlier.getState();
                // Finished one way or the other: asking again means sending again.
                if (state === 'completed' || state === 'failed') await earlier.remove();
                else {
                    // Waiting for a retry: try now. Refused only when it has just left that state.
                    if (state === 'delayed') await earlier.promote().catch(() => undefined);
                    return earlier;
                }
            }
            return await this.emailQueue!.add('send-email', toQueuedMail(options), jobId ? { ...EMAIL_JOB_OPTIONS, jobId } : EMAIL_JOB_OPTIONS);
        } catch (error) {
            this.logger.warn(`Could not enqueue email, sending synchronously: ${error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }

    /** How the first attempt ended, or `pending` at the deadline even when Redis stops answering. */
    private async firstAttempt(queued: Job, deadline: number): Promise<MailDelivery> {
        const followed = await within(this.follow(queued, deadline), Math.max(deadline - Date.now(), DELIVERY_POLL_MS));
        return followed ?? { delivered: false, pending: true };
    }

    private async follow(queued: Job, deadline: number): Promise<MailDelivery> {
        try {
            for (;;) {
                const state = await queued.getState();
                // `delayed` = the attempt failed and the next one is scheduled.
                if (state === 'completed' || state === 'failed' || state === 'delayed') {
                    if (state !== 'delayed') this.held.delete(String(queued.id));
                    const job = await this.emailQueue!.getJob(queued.id);
                    if (state !== 'completed') return { delivered: false, pending: state === 'delayed', error: job?.failedReason };
                    return completedOutcome(job?.returnvalue);
                }
                if (Date.now() >= deadline) return { delivered: false, pending: true };
                await new Promise((resolve) => setTimeout(resolve, DELIVERY_POLL_MS));
            }
        } catch (error) {
            this.logger.warn(`Could not follow email job ${queued.id}: ${error instanceof Error ? error.message : String(error)}`);
            return { delivered: false, pending: true };
        }
    }

    /** Emails waiting in the queue (including those waiting for a retry) and those that gave up; null without Redis. */
    async queueCounts(): Promise<{ waiting: number; failed: number } | null> {
        if (!this.queueEnabled) return null;
        try {
            const c = await this.emailQueue!.getJobCounts();
            return { waiting: (c.waiting ?? 0) + (c.delayed ?? 0) + (c.active ?? 0), failed: c.failed ?? 0 };
        } catch (error) {
            this.logger.warn(`Could not read email queue counts: ${error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }

    /** Puts every failed email job back in the queue for one more try now. Returns how many went back. */
    async retryFailedJobs(): Promise<number> {
        if (!this.queueEnabled) return 0;
        const jobs = await this.emailQueue!.getFailed(0, EMAIL_JOB_OPTIONS.removeOnFail - 1);
        let retried = 0;
        for (const job of jobs) {
            try {
                await job.retry();
                retried++;
            } catch (error) {
                this.logger.warn(`Could not retry email job ${job.id}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        return retried;
    }

    /** Bypasses the queue. Used by the Settings "send test email" action. */
    async sendNow(options: ISendMailOptions): Promise<MailSendResult> {
        return this.transport.send(options);
    }
}

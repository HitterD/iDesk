import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Job, Queue } from 'bull';
import { ISendMailOptions } from '@nestjs-modules/mailer';
import { MailSendResult, MailTransportService } from './mail-transport.service';
import { toQueuedMail } from './queued-mail';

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

/** What is known about one message. `pending` = not delivered yet, but the queue still holds it. */
export interface MailDelivery {
    delivered: boolean;
    pending?: boolean;
    error?: string;
}

/**
 * Single entry point for every outgoing email in the application.
 *
 * Delivery is hybrid: when Redis is up the message is handed to the `emails`
 * Bull queue (retries with exponential backoff, survives a restart); when it is
 * not, the message is sent inline so notifications still work on a Redis-less
 * deployment. Callers never learn which path was taken and never see a throw —
 * email is a side effect of a business action and must not fail it.
 */
@Injectable()
export class MailDispatchService {
    private readonly logger = new Logger(MailDispatchService.name);
    private readonly queueEnabled: boolean;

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
    }

    /**
     * Queues or sends a message. Resolves to `{ queued: true }` when the job was
     * accepted by the queue — delivery has not happened yet at that point.
     */
    async send(options: ISendMailOptions): Promise<MailSendResult & { queued?: boolean }> {
        if (await this.enqueue(options)) return { success: true, queued: true };
        return this.transport.send(options);
    }

    /**
     * For callers that must record whether a message really went out. Messages are queued as with
     * `send`, then watched until their first attempt ends or `waitMs` passes. Results follow the
     * order of `messages`; a `pending` one is retried by the queue afterwards.
     */
    async deliver(messages: ISendMailOptions[], waitMs: number): Promise<MailDelivery[]> {
        const results: (Job | MailDelivery)[] = [];
        for (const options of messages) {
            const job = await this.enqueue(options);
            if (job) results.push(job);
            else {
                const sent = await this.transport.send(options);
                results.push({ delivered: sent.success, error: sent.error });
            }
        }
        const deadline = Date.now() + waitMs;
        return Promise.all(results.map((result) => ('delivered' in result ? result : this.firstAttempt(result, deadline))));
    }

    /** The queued job, or null when the message has to be sent directly. */
    private async enqueue(options: ISendMailOptions): Promise<Job | null> {
        if (!this.queueEnabled) return null;
        try {
            return await this.emailQueue!.add('send-email', toQueuedMail(options), EMAIL_JOB_OPTIONS);
        } catch (error) {
            // Redis went away mid-flight; the caller sends directly rather than dropping the message.
            this.logger.warn(`Could not enqueue email, sending synchronously: ${error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }

    private async firstAttempt(queued: Job, deadline: number): Promise<MailDelivery> {
        try {
            for (;;) {
                const state = await queued.getState();
                // `delayed` = the attempt failed and the next one is scheduled.
                if (state === 'completed' || state === 'failed' || state === 'delayed') {
                    const job = await this.emailQueue!.getJob(queued.id);
                    if (state !== 'completed') return { delivered: false, pending: state === 'delayed', error: job?.failedReason };
                    return job?.returnvalue?.skipped ? { delivered: false, error: job.returnvalue.reason } : { delivered: true };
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

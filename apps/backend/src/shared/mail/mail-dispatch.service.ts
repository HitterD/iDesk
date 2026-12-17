import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { ISendMailOptions } from '@nestjs-modules/mailer';
import { MailSendResult, MailTransportService } from './mail-transport.service';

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
        if (this.queueEnabled) {
            try {
                await this.emailQueue!.add('send-email', options, EMAIL_JOB_OPTIONS);
                return { success: true, queued: true };
            } catch (error) {
                // Redis went away mid-flight; fall through to a direct send
                // rather than dropping the notification.
                this.logger.warn(
                    `Could not enqueue email, sending synchronously: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        return this.transport.send(options);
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

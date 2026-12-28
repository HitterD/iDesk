import { Processor, Process, OnQueueFailed, OnQueueCompleted } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { MailTransportService } from './mail-transport.service';
import { buildAppUrl } from './app-url.util';
import { isPermanentMailError } from './mail-error.util';
import { hasLegacyBufferAttachment } from './queued-mail';

export interface EmailJobData {
    to: string | string[];
    subject: string;
    template: string;
    context: Record<string, any>;
    attachments?: Array<{
        filename: string;
        path?: string;
        content?: Buffer;
    }>;
    cc?: string[];
    bcc?: string[];
    replyTo?: string;
}

export interface BulkEmailJobData {
    recipients: Array<{
        email: string;
        context: Record<string, any>;
    }>;
    subject: string;
    template: string;
    baseContext?: Record<string, any>;
}

/** How many failed jobs that still carry a file are kept. */
export const MAX_FAILED_WITH_ATTACHMENTS = 50;

@Processor('emails')
export class EmailProcessor {
    private readonly logger = new Logger(EmailProcessor.name);

    constructor(private readonly mailTransport: MailTransportService) {}

    @Process()
    async handleDefault(job: Job<EmailJobData | any>) {
        this.logger.debug(`Processing default email job ${job.id}`);
        if (job.data && (job.data.to || job.data.recipientEmail)) {
            if (job.data.recipientEmail && job.data.ticketNumber) {
                return this.handleTicketNotification(job as any);
            }
            if (job.data.to && job.data.subject) {
                return this.handleSendEmail(job as any);
            }
        }
        this.logger.log(`Default email job ${job.id} handled successfully`);
        return { success: true, handled: '__default__', jobId: job.id };
    }

    @Process('send-email')
    async handleSendEmail(job: Job<EmailJobData>) {
        const { to, subject } = job.data;
        
        this.logger.debug(`Processing email job ${job.id} to ${Array.isArray(to) ? to.join(', ') : to}`);

        if (hasLegacyBufferAttachment(job.data)) {
            await job.discard();
            throw new Error('Not sent: queued before attachments were stored as base64. Send the report again from Reports.');
        }

        // The whole message as dispatched: picking fields here once dropped `text` and `html`.
        const result = await this.mailTransport.send(job.data);
        if (result.skipped) {
            this.logger.warn(`Email skipped (disabled/unconfigured): ${result.error}`);
            await this.releaseAttachments(job);
            return { success: true, skipped: true, reason: result.error, to, subject };
        }
        if (!result.success) {
            this.logger.error(`Failed to send email: ${result.error}`);
            // The server rejected the address itself: retrying for hours cannot help.
            if (isPermanentMailError(result.error)) await job.discard();
            throw new Error(result.error);
        }
        this.logger.log(`Email sent successfully to ${Array.isArray(to) ? to.join(', ') : to}`);
        await this.releaseAttachments(job);
        return { success: true, to, subject };
    }

    /**
     * A finished job stays in Redis for a while; drop the file bytes it no longer needs. Never throws:
     * failing the job here would send the mail a second time.
     */
    private async releaseAttachments(job: Job<EmailJobData>): Promise<void> {
        if (!job.data.attachments?.length) return;
        try {
            await job.update({ ...job.data, attachments: undefined });
        } catch (error: any) {
            this.logger.warn(`Could not drop the attachments of email job ${job.id}: ${error.message}`);
        }
    }

    @Process('send-bulk-email')
    async handleSendBulkEmail(job: Job<BulkEmailJobData>) {
        const { recipients, subject, template, baseContext } = job.data;
        
        this.logger.debug(`Processing bulk email job ${job.id} for ${recipients.length} recipients`);

        const results = {
            success: 0,
            failed: 0,
            errors: [] as string[],
        };

        for (const recipient of recipients) {
            try {
                await this.mailTransport.send({
                    to: recipient.email,
                    subject,
                    template,
                    context: { ...baseContext, ...recipient.context },
                });
                results.success++;
            } catch (error: any) {
                results.failed++;
                results.errors.push(`${recipient.email}: ${error.message}`);
                this.logger.error(`Failed to send email to ${recipient.email}: ${error.message}`);
            }

            // Small delay between emails to avoid rate limiting
            await this.delay(100);
        }

        this.logger.log(`Bulk email completed: ${results.success} sent, ${results.failed} failed`);
        return results;
    }

    @Process('send-ticket-notification')
    async handleTicketNotification(job: Job<{
        type: 'created' | 'assigned' | 'updated' | 'resolved' | 'comment';
        ticketId: string;
        ticketNumber: string;
        title: string;
        recipientEmail: string;
        recipientName: string;
        additionalContext?: Record<string, any>;
    }>) {
        const { type, ticketId, ticketNumber, title, recipientEmail, recipientName, additionalContext } = job.data;
        
        const templateMap = {
            created: 'ticket-created',
            assigned: 'ticket-assigned',
            updated: 'ticket-updated',
            resolved: 'ticket-resolved',
            comment: 'ticket-comment',
        };

        const subjectMap = {
            created: `New Ticket #${ticketNumber}: ${title}`,
            assigned: `Ticket #${ticketNumber} Assigned to You`,
            updated: `Ticket #${ticketNumber} Updated`,
            resolved: `Ticket #${ticketNumber} Resolved`,
            comment: `New Comment on Ticket #${ticketNumber}`,
        };

        try {
            await this.mailTransport.send({
                to: recipientEmail,
                subject: subjectMap[type],
                template: templateMap[type],
                context: {
                    recipientName,
                    ticketId,
                    ticketNumber,
                    title,
                    ticketUrl: buildAppUrl(`/tickets/${ticketId}`),
                    ...additionalContext,
                },
            });

            return { success: true, type, ticketNumber };
        } catch (error: any) {
            this.logger.error(`Failed to send ticket notification: ${error.message}`);
            throw error;
        }
    }

    @Process('send-contract-reminder')
    async handleContractReminder(job: Job<{
        contractId: string;
        contractNumber: string;
        companyName: string;
        expiryDate: string;
        daysUntilExpiry: number;
        recipientEmail: string;
        recipientName: string;
    }>) {
        const { contractNumber, companyName, expiryDate, daysUntilExpiry, recipientEmail, recipientName, contractId } = job.data;

        try {
            await this.mailTransport.send({
                to: recipientEmail,
                subject: `Contract Renewal Reminder: ${companyName} expires in ${daysUntilExpiry} days`,
                template: 'contract-reminder',
                context: {
                    recipientName,
                    contractNumber,
                    companyName,
                    expiryDate,
                    daysUntilExpiry,
                    contractUrl: buildAppUrl(`/renewals/${contractId}`),
                    year: new Date().getFullYear(),
                },
            });

            return { success: true, contractNumber, daysUntilExpiry };
        } catch (error: any) {
            this.logger.error(`Failed to send contract reminder: ${error.message}`);
            throw error;
        }
    }

    @OnQueueFailed()
    async onFailed(job: Job, error: Error) {
        this.logger.error(
            `Email job ${job.id} failed after ${job.attemptsMade} attempts: ${error.message}`,
            error.stack,
        );
        await this.trimFailedAttachments(job);
    }

    /**
     * Jobs that gave up keep their files for "send again"; only the newest of those stay, so Redis does
     * not grow by hundreds of MB. `removeOnFail` cannot do this: it would trim every failed mail.
     */
    private async trimFailedAttachments(job: Job): Promise<void> {
        if (!job.data?.attachments?.length) return;
        try {
            // Still being retried: nothing joined the failed set.
            if (!(await job.isFailed())) return;
            const failed = await job.queue.getFailed(0, -1);
            const withFiles = failed.filter((other) => other?.data?.attachments?.length);
            await Promise.all(withFiles.slice(MAX_FAILED_WITH_ATTACHMENTS).map((old) => old.remove()));
        } catch (error: any) {
            this.logger.warn(`Could not trim failed email jobs: ${error.message}`);
        }
    }

    @OnQueueCompleted()
    onCompleted(job: Job, result: any) {
        this.logger.debug(`Email job ${job.id} completed: ${JSON.stringify(result)}`);
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

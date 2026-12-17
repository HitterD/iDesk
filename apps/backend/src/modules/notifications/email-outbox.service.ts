import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationLog } from './entities/notification-log.entity';
import { MailDispatchService } from '../../shared/mail/mail-dispatch.service';
import { CANCELLED_PREFIX, EMAIL_RETRY_MINUTES, SKIPPED_PREFIX } from './utils/delivery-retry.util';

const DAY_MS = 24 * 60 * 60_000;
/** Failed emails older than this are left alone: the news in them is stale. */
const RESEND_WINDOW_DAYS = 7;
/** Rows cancelled or skipped on purpose are not failures. The prefixes are fixed text in this code, not input. */
const NOT_ON_PURPOSE = `("errorMessage" IS NULL OR ("errorMessage" NOT LIKE '${CANCELLED_PREFIX}%' AND "errorMessage" NOT LIKE '${SKIPPED_PREFIX}%'))`;

export interface EmailOutboxSummary {
    /** Notification emails still to go: waiting for a retry or for quiet hours to end. */
    waiting: number;
    /** Notification emails that gave up in the last 7 days (not counting ones cancelled on purpose). */
    failed: number;
    lastError: string | null;
    lastErrorAt: string | null;
    /** Other emails (approvals, reports, reminders) in the mail queue; null when the queue is not running. */
    otherMail: { waiting: number; failed: number } | null;
}

/** What Settings > Email shows about emails that have not gone out, and its "send all again" action. */
@Injectable()
export class EmailOutboxService {
    constructor(
        @InjectRepository(NotificationLog) private readonly logRepo: Repository<NotificationLog>,
        private readonly mailDispatch: MailDispatchService,
    ) { }

    async summary(now: Date = new Date()): Promise<EmailOutboxSummary> {
        const since = new Date(now.getTime() - RESEND_WINDOW_DAYS * DAY_MS);
        const recent = new Date(now.getTime() - 2 * DAY_MS);
        const [counts] = await this.logRepo.query(
            `SELECT
                COUNT(*) FILTER (WHERE (status = 'FAILED' AND "retryCount" < $1) OR (status = 'PENDING' AND "createdAt" > $2))::int AS waiting,
                COUNT(*) FILTER (WHERE status = 'PERMANENTLY_FAILED' AND ${NOT_ON_PURPOSE})::int AS failed
             FROM notification_logs
             WHERE channel = 'EMAIL' AND "createdAt" > $3`,
            [EMAIL_RETRY_MINUTES.length, recent, since],
        );
        const [last] = await this.logRepo.query(
            `SELECT "errorMessage", "createdAt" FROM notification_logs
             WHERE channel = 'EMAIL' AND status IN ('FAILED', 'PERMANENTLY_FAILED') AND "createdAt" > $1
               AND "errorMessage" IS NOT NULL AND ${NOT_ON_PURPOSE}
             ORDER BY "createdAt" DESC LIMIT 1`,
            [since],
        );
        return {
            waiting: Number(counts?.waiting ?? 0),
            failed: Number(counts?.failed ?? 0),
            lastError: last?.errorMessage ?? null,
            lastErrorAt: last ? new Date(last.createdAt).toISOString() : null,
            otherMail: await this.mailDispatch.queueCounts(),
        };
    }

    /**
     * Sends again, now, every notification email from the last 7 days that failed or is waiting
     * for a retry, with a fresh set of retries; and puts failed jobs of the mail queue back.
     * Each email is still checked against the recipient's access and settings before it goes.
     */
    async resendAll(now: Date = new Date()): Promise<{ notifications: number; otherMail: number }> {
        const since = new Date(now.getTime() - RESEND_WINDOW_DAYS * DAY_MS);
        const result = await this.logRepo.query(
            `UPDATE notification_logs
             SET status = 'FAILED', "retryCount" = 0, "nextAttemptAt" = $1
             WHERE channel = 'EMAIL' AND "createdAt" > $2
               AND (status = 'FAILED' OR (status = 'PERMANENTLY_FAILED' AND ${NOT_ON_PURPOSE}))`,
            [now, since],
        );
        const notifications = Array.isArray(result) && typeof result[1] === 'number' ? result[1] : 0;
        const otherMail = await this.mailDispatch.retryFailedJobs();
        return { notifications, otherMail };
    }
}

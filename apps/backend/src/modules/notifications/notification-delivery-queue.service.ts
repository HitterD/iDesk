import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { NotificationLog, DeliveryChannel, DeliveryStatus } from './entities/notification-log.entity';
import { NotificationType } from './entities/notification.entity';
import { User } from '../users/entities/user.entity';
import { NotificationCenterService } from './notification-center.service';
import { isInQuietHours } from './notification-preference-gate.service';
import { EmailChannelService } from './channels/email-channel.service';
import { InAppChannelService } from './channels/inapp-channel.service';
import { PushChannelService } from './channels/push-channel.service';
import { DeliveryResult, INotificationChannel } from './interfaces/notification-channel.interface';
import { TicketNoteVisibilityService } from '../ticketing/notes/ticket-note-visibility.service';
import {
    CANCELLED_PREFIX, EMAIL_RETRY_MINUTES, logUpdateAfterTry, quietHoursEndAfter,
} from './utils/delivery-retry.util';

const BATCH_SIZE = 50;
const LEASE_MINUTES = 10;
const OTHER_CHANNEL_RETRIES = 3;

/**
 * Retries notification deliveries that failed, and sends emails held back by quiet hours.
 * Rows are claimed with FOR UPDATE SKIP LOCKED and a 10-minute lease, so with several servers
 * each row is handled by one of them; a server that dies mid-send leaves the row to be picked up
 * again when the lease runs out. Before each email retry it checks the recipient still has access
 * to the note and still wants the email, and uses their current address.
 */
@Injectable()
export class NotificationDeliveryQueueService {
    private readonly logger = new Logger(NotificationDeliveryQueueService.name);
    private running = false;

    constructor(
        @InjectRepository(NotificationLog) private readonly logRepo: Repository<NotificationLog>,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        private readonly center: NotificationCenterService,
        private readonly emailChannel: EmailChannelService,
        private readonly inAppChannel: InAppChannelService,
        private readonly pushChannel: PushChannelService,
        @Optional() private readonly noteVisibility?: TicketNoteVisibilityService,
    ) { }

    @Cron(CronExpression.EVERY_MINUTE)
    async processDue(): Promise<number> {
        if (this.running) return 0;
        this.running = true;
        try {
            const ids = await this.claimDue(new Date());
            for (const id of ids) await this.processOne(id);
            return ids.length;
        } catch (error) {
            this.logger.error(`Delivery queue run failed: ${(error as Error).message}`);
            return 0;
        } finally {
            this.running = false;
        }
    }

    /** Marks up to one batch of due rows as taken (by pushing their due time forward) and returns their ids. */
    async claimDue(now: Date): Promise<string[]> {
        const lease = new Date(now.getTime() + LEASE_MINUTES * 60_000);
        const stuckBefore = new Date(now.getTime() - LEASE_MINUTES * 60_000);
        const oldest = new Date(now.getTime() - 2 * 24 * 60 * 60_000);
        const rows: Array<{ id: string }> = await this.logRepo.query(
            `UPDATE notification_logs SET "nextAttemptAt" = $1
             WHERE id IN (
                 SELECT id FROM notification_logs
                 WHERE "retryCount" < (CASE WHEN channel = 'EMAIL' THEN $2::int ELSE $3::int END)
                   AND (
                       (status IN ('FAILED', 'PENDING') AND "nextAttemptAt" <= $4)
                       OR (status = 'FAILED' AND "nextAttemptAt" IS NULL AND "createdAt" > $6)
                       OR (status = 'PENDING' AND channel = 'EMAIL' AND "nextAttemptAt" IS NULL
                           AND "createdAt" <= $5 AND "createdAt" > $6)
                   )
                 ORDER BY "createdAt"
                 LIMIT $7
                 FOR UPDATE SKIP LOCKED
             )
             RETURNING id`,
            [lease, EMAIL_RETRY_MINUTES.length, OTHER_CHANNEL_RETRIES, now, stuckBefore, oldest, BATCH_SIZE],
        );
        // node-postgres returns [rows, count] for UPDATE ... RETURNING through TypeORM.
        const list = Array.isArray(rows[0]) ? (rows[0] as Array<{ id: string }>) : rows;
        return list.map(row => row.id);
    }

    async processOne(id: string): Promise<void> {
        const log = await this.logRepo.findOne({ where: { id }, relations: ['notification'] });
        if (!log?.notification) return;
        try {
            const recipient = await this.currentRecipient(log);
            if (typeof recipient === 'object') {
                await this.logRepo.update(log.id, recipient);
                return;
            }
            const result = await this.send(log, recipient);
            await this.logRepo.update(log.id, {
                ...logUpdateAfterTry(result, log.channel, log.retryCount + 1),
                recipient,
                retryCount: log.retryCount + 1,
            } as Partial<NotificationLog>);
        } catch (error) {
            const failed: DeliveryResult = { success: false, channel: log.channel, error: (error as Error).message, timestamp: new Date() };
            await this.logRepo.update(log.id, {
                ...logUpdateAfterTry(failed, log.channel, log.retryCount + 1),
                retryCount: log.retryCount + 1,
            } as Partial<NotificationLog>);
        }
    }

    /**
     * The address to use now, or the log change to make instead of sending: cancelled when the
     * person lost access or turned the email off, moved to the end of their quiet hours when in them.
     */
    private async currentRecipient(log: NotificationLog): Promise<string | Partial<NotificationLog>> {
        const notification = log.notification;
        const cancel = (why: string) => ({ status: DeliveryStatus.PERMANENTLY_FAILED, errorMessage: CANCELLED_PREFIX + why, nextAttemptAt: null });
        const user = await this.userRepo.findOne({ where: { id: notification.userId } });
        if (!user || user.isActive === false) return cancel('akun penerima tidak aktif');
        if (notification.type === NotificationType.TICKET_NOTE && this.noteVisibility &&
            !(await this.noteVisibility.filter(notification.userId, [notification])).length) {
            return cancel('penerima tidak lagi punya akses ke catatan');
        }
        if (log.channel !== DeliveryChannel.EMAIL) return log.recipient;

        const prefs = await this.center.getOrCreatePreferences(notification.userId);
        if (!prefs.emailEnabled || prefs.typeSettings?.[notification.type]?.email === false) {
            return cancel('penerima mematikan email untuk notifikasi ini');
        }
        if (!prefs.emailAddress) return cancel('penerima tidak punya alamat email');
        const now = new Date();
        if (isInQuietHours(prefs, now)) {
            const due = quietHoursEndAfter(prefs, now);
            if (due) return { nextAttemptAt: due };
        }
        return prefs.emailAddress;
    }

    private send(log: NotificationLog, recipient: string): Promise<DeliveryResult> {
        const channels: Partial<Record<DeliveryChannel, INotificationChannel>> = {
            [DeliveryChannel.EMAIL]: this.emailChannel,
            [DeliveryChannel.IN_APP]: this.inAppChannel,
            [DeliveryChannel.PUSH]: this.pushChannel,
        };
        const channel = channels[log.channel];
        if (!channel) {
            return Promise.resolve({ success: false, permanent: true, channel: log.channel, error: 'Kanal tidak tersedia', timestamp: new Date() });
        }
        const n = log.notification;
        return channel.send({
            notificationId: n.id,
            recipient,
            title: n.title,
            body: n.message,
            data: { ticketId: n.ticketId, link: n.link, type: n.type },
        });
    }
}

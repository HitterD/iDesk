import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    ManyToOne,
    JoinColumn,
    Index,
} from 'typeorm';
import { Notification } from './notification.entity';

export enum DeliveryChannel {
    IN_APP = 'IN_APP',
    EMAIL = 'EMAIL',
    /** Legacy: logs from the retired Telegram channel. */
    TELEGRAM = 'TELEGRAM',
    PUSH = 'PUSH',
    SMS = 'SMS',
}

export enum DeliveryStatus {
    PENDING = 'PENDING',
    SENT = 'SENT',
    DELIVERED = 'DELIVERED',
    FAILED = 'FAILED',
    BOUNCED = 'BOUNCED',
    PERMANENTLY_FAILED = 'PERMANENTLY_FAILED',
}

@Entity('notification_logs')
@Index(['notificationId'])
@Index(['channel', 'status'])
@Index(['createdAt'])
@Index('idx_notification_logs_status_next_attempt', ['status', 'nextAttemptAt'])
export class NotificationLog {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column()
    notificationId: string;

    @ManyToOne(() => Notification, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'notificationId' })
    notification: Notification;

    @Column({
        type: 'enum',
        enum: DeliveryChannel,
    })
    channel: DeliveryChannel;

    @Column({
        type: 'enum',
        enum: DeliveryStatus,
        default: DeliveryStatus.PENDING,
    })
    status: DeliveryStatus;

    @Column({ nullable: true })
    recipient: string; // email address, chat ID, device token, etc.

    @Column({ nullable: true })
    externalMessageId: string; // Message ID from external service (e.g., email provider)

    @Column({ type: 'varchar', nullable: true })
    errorMessage: string;

    @Column({ type: 'int', default: 0 })
    retryCount: number;

    /** When a waiting or failed delivery is due to be tried again (notification-delivery-queue.service.ts). */
    @Column({ type: 'timestamp', nullable: true })
    nextAttemptAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    sentAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    deliveredAt: Date;

    @CreateDateColumn()
    createdAt: Date;
}

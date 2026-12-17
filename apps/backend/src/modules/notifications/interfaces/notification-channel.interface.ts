import { NotificationType } from '../entities/notification.entity';
import { DeliveryChannel } from '../entities/notification-log.entity';

/**
 * Payload for creating a notification
 */
export interface NotificationPayload {
    /** Optional stable identity for transactional outbox retries. */
    id?: string;
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    ticketId?: string;
    referenceId?: string;
    link?: string;
    data?: Record<string, unknown>;
    channels?: DeliveryChannel[];
    priority?: NotificationPriority;
    /** Collapses / throttles Web Push alerts using this tag (e.g. `ticket-note:<noteId>`). */
    pushTag?: string;
    /** Updates an existing unread (userId, type, referenceId) notification row in-place. */
    groupUnread?: boolean;
    /** Transient ticket ID checked against active ticket viewers without storing notification.ticketId. */
    viewingTicketId?: string;
    /** Bypasses per-target alert cooldown (still suppresses if user is viewing or already read). */
    bypassPushCooldown?: boolean;
}

export enum NotificationPriority {
    LOW = 'LOW',
    NORMAL = 'NORMAL',
    HIGH = 'HIGH',
    URGENT = 'URGENT',
}

/**
 * Payload for channel-specific delivery
 */
export interface ChannelDeliveryPayload {
    notificationId: string;
    recipient: string;
    title: string;
    body: string;
    htmlBody?: string;
    data?: Record<string, unknown>;
    priority?: NotificationPriority;
}

/**
 * Result from channel delivery attempt
 */
export interface DeliveryResult {
    success: boolean;
    channel: DeliveryChannel;
    messageId?: string;
    error?: string;
    /** Deliberately not sent (e.g. the user's iPop Notifier already alerts them): handled, so never retried. */
    skipped?: boolean;
    /** Rejected for good (e.g. the mail server says the address does not exist): trying again cannot help. */
    permanent?: boolean;
    timestamp: Date;
}

/**
 * Interface that all notification channels must implement
 */
export interface INotificationChannel {
    readonly channelType: DeliveryChannel;

    /**
     * Send a notification through this channel
     */
    send(payload: ChannelDeliveryPayload): Promise<DeliveryResult>;

    /**
     * Check if a recipient can receive notifications through this channel
     */
    validateRecipient(recipient: string): Promise<boolean>;

    /**
     * Check if the channel is currently available/configured
     */
    isAvailable(): boolean;
}

/**
 * Notification with resolved preferences for routing
 */
export interface NotificationWithRouting {
    notification: {
        id: string;
        userId: string;
        type: NotificationType;
        title: string;
        message: string;
        ticketId?: string;
        link?: string;
    };
    channels: DeliveryChannel[];
    recipients: Record<DeliveryChannel, string>;
    priority: NotificationPriority;
}

/**
 * Digest item for batched notifications
 */
export interface DigestItem {
    notificationId: string;
    type: NotificationType;
    title: string;
    message: string;
    ticketId?: string;
    createdAt: Date;
}

/**
 * Digest payload for sending batched notifications
 */
export interface DigestPayload {
    userId: string;
    recipient: string;
    channel: DeliveryChannel;
    items: DigestItem[];
    periodStart: Date;
    periodEnd: Date;
}

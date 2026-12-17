import { Injectable, Logger } from '@nestjs/common';
import { MailTransportService } from '../../../shared/mail/mail-transport.service';
import { buildAppUrl, getFrontendBaseUrl } from '../../../shared/mail/app-url.util';
import {
    INotificationChannel,
    ChannelDeliveryPayload,
    DeliveryResult,
} from '../interfaces/notification-channel.interface';
import { DeliveryChannel } from '../entities/notification-log.entity';
import { isPermanentMailError } from '../utils/delivery-retry.util';

/** Absolute form of an in-app link; already-absolute links (and none) are passed through. */
export function absoluteLink(link: unknown): string | undefined {
    if (typeof link !== 'string' || !link) return undefined;
    return /^https?:\/\//i.test(link) ? link : buildAppUrl(link);
}

@Injectable()
export class EmailChannelService implements INotificationChannel {
    private readonly logger = new Logger(EmailChannelService.name);
    readonly channelType = DeliveryChannel.EMAIL;

    constructor(private readonly mailTransport: MailTransportService) {}

    async send(payload: ChannelDeliveryPayload): Promise<DeliveryResult> {
        const timestamp = new Date();

        try {
            const result = await this.mailTransport.send({
                to: payload.recipient,
                subject: payload.title,
                template: 'notification', // Uses templates/notification.hbs
                context: {
                    title: payload.title,
                    message: payload.body,
                    // Read in a mail client: the button needs an absolute address.
                    link: absoluteLink(payload.data?.link),
                    ticketId: payload.data?.ticketId,
                    notificationId: payload.notificationId,
                    baseUrl: getFrontendBaseUrl(),
                    year: new Date().getFullYear(),
                },
            });

            if (result.skipped) {
                this.logger.warn(`Email skipped for ${payload.recipient}: ${result.error}`);
                return { success: false, skipped: true, channel: this.channelType, error: result.error, timestamp };
            }
            if (!result.success) {
                this.logger.error(`Failed to send email to ${payload.recipient}: ${result.error}`);
                const permanent = isPermanentMailError(result.error);
                return { success: false, permanent, channel: this.channelType, error: result.error, timestamp };
            }
            this.logger.log(`Email sent to ${payload.recipient}: ${result.messageId}`);

            return {
                success: true,
                channel: this.channelType,
                messageId: result.messageId,
                timestamp,
            };
        } catch (error) {
            this.logger.error(`Email channel unexpected error for ${payload.recipient}:`, error);

            return {
                success: false,
                channel: this.channelType,
                error: error instanceof Error ? error.message : 'Unknown error',
                timestamp,
            };
        }
    }

    async validateRecipient(recipient: string): Promise<boolean> {
        // Basic email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return emailRegex.test(recipient);
    }

    isAvailable(): boolean {
        // Check if mailer is configured
        return true; // MailerModule is always available if loaded
    }
}

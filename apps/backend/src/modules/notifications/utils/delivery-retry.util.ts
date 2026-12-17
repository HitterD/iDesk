import { DeliveryChannel, DeliveryStatus } from '../entities/notification-log.entity';

export { isPermanentMailError } from '../../../shared/mail/mail-error.util';

/**
 * Minutes to wait before each retry of a failed email: about 16 hours in all, so an outage of the
 * mail server overnight is covered. Other channels use the first three steps only.
 */
export const EMAIL_RETRY_MINUTES = [1, 5, 15, 30, 60, 120, 240, 480];
const OTHER_CHANNEL_RETRIES = 3;

/** How many retries a channel gets after the first try. */
export function maxRetriesFor(channel: DeliveryChannel): number {
    return channel === DeliveryChannel.EMAIL ? EMAIL_RETRY_MINUTES.length : OTHER_CHANNEL_RETRIES;
}

/**
 * When to try again after `retriesDone` retries have already happened (0 after the first, live try),
 * or null when the channel has used all its retries.
 */
export function nextRetryAt(channel: DeliveryChannel, retriesDone: number, from: Date = new Date()): Date | null {
    if (retriesDone >= maxRetriesFor(channel)) return null;
    const minutes = EMAIL_RETRY_MINUTES[Math.min(retriesDone, EMAIL_RETRY_MINUTES.length - 1)];
    return new Date(from.getTime() + minutes * 60_000);
}

type QuietPrefs = { quietHoursEnabled?: boolean; quietHoursStart?: string | null; quietHoursEnd?: string | null; timezone?: string | null };

/** The moment the user's quiet hours end, given that `at` falls inside them; null if that cannot be worked out. */
export function quietHoursEndAfter(prefs: QuietPrefs, at: Date): Date | null {
    if (!prefs.quietHoursEnabled || !prefs.quietHoursEnd) return null;
    const toMinutes = (hhmm: string) => {
        const [h, m] = hhmm.split(':').map(Number);
        return h * 60 + m;
    };
    let current: number;
    try {
        const clock = new Intl.DateTimeFormat('en-GB', {
            timeZone: prefs.timezone || 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(at);
        current = toMinutes(clock) % (24 * 60);
    } catch {
        return null;
    }
    const end = toMinutes(prefs.quietHoursEnd);
    if (Number.isNaN(end)) return null;
    const minutesLeft = ((end - current) % (24 * 60) + 24 * 60) % (24 * 60) || 24 * 60;
    const startOfMinute = at.getTime() - (at.getUTCSeconds() * 1000 + at.getUTCMilliseconds());
    return new Date(startOfMinute + minutesLeft * 60_000);
}

/** errorMessage prefixes for rows that were not sent on purpose; they are not failures to resend. */
export const CANCELLED_PREFIX = 'Dibatalkan: ';
export const SKIPPED_PREFIX = 'Dilewati: ';

type SendOutcome = { success: boolean; skipped?: boolean; permanent?: boolean; error?: string; messageId?: string; timestamp: Date };

/**
 * The log fields to save after a try. `retriesDone` counts this try when it was itself a retry
 * (0 after the first, live try), so the next wait follows the schedule above.
 */
export function logUpdateAfterTry(result: SendOutcome, channel: DeliveryChannel, retriesDone: number, now: Date = new Date()) {
    if (result.success) {
        return { status: DeliveryStatus.SENT, externalMessageId: result.messageId, errorMessage: null, sentAt: result.timestamp, nextAttemptAt: null };
    }
    if (result.skipped) {
        return { status: DeliveryStatus.PERMANENTLY_FAILED, errorMessage: SKIPPED_PREFIX + (result.error ?? 'pengiriman dimatikan'), nextAttemptAt: null };
    }
    const next = result.permanent ? null : nextRetryAt(channel, retriesDone, now);
    return {
        status: next ? DeliveryStatus.FAILED : DeliveryStatus.PERMANENTLY_FAILED,
        errorMessage: result.error ?? 'Pengiriman gagal',
        nextAttemptAt: next,
    };
}

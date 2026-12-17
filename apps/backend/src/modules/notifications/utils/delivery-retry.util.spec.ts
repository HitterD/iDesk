import { DeliveryChannel, DeliveryStatus } from '../entities/notification-log.entity';
import {
    CANCELLED_PREFIX, SKIPPED_PREFIX, isPermanentMailError, logUpdateAfterTry, maxRetriesFor, nextRetryAt, quietHoursEndAfter,
} from './delivery-retry.util';

const at = new Date('2026-12-17T03:00:00.000Z');
const minutesAfter = (d: Date | null) => (d ? (d.getTime() - at.getTime()) / 60_000 : null);

describe('delivery retry schedule', () => {
    it('gives email eight retries spread over about 16 hours', () => {
        const waits = Array.from({ length: 9 }, (_, done) => minutesAfter(nextRetryAt(DeliveryChannel.EMAIL, done, at)));
        expect(waits).toEqual([1, 5, 15, 30, 60, 120, 240, 480, null]);
        expect(maxRetriesFor(DeliveryChannel.EMAIL)).toBe(8);
    });

    it('gives other channels three retries', () => {
        const waits = Array.from({ length: 4 }, (_, done) => minutesAfter(nextRetryAt(DeliveryChannel.PUSH, done, at)));
        expect(waits).toEqual([1, 5, 15, null]);
    });
});

describe('isPermanentMailError', () => {
    it.each([
        ['550 5.1.1 <x@kapalapi.co.id>: Recipient address rejected: User unknown', true],
        ['553 sorry, that domain is not in my list of allowed rcpthosts', true],
        ['Can\'t send mail - all recipients were rejected: 5.1.2 bad host', true],
        ['connect ETIMEDOUT 10.0.0.5:465', false],
        ['535 5.7.8 Authentication failed', false],
        ['452 4.2.2 Mailbox full', false],
        [undefined, false],
    ])('%s -> %s', (error, expected) => {
        expect(isPermanentMailError(error)).toBe(expected);
    });
});

describe('quietHoursEndAfter', () => {
    const prefs = { quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00', timezone: 'Asia/Jakarta' };

    it('returns the next end of quiet hours in the user\'s time zone', () => {
        // 23:30 WIB on the 16th -> 07:00 WIB on the 17th (00:00 UTC).
        const end = quietHoursEndAfter(prefs, new Date('2026-12-16T16:30:45.000Z'));
        expect(end?.toISOString()).toBe('2026-12-17T00:00:00.000Z');
    });

    it('works after midnight too', () => {
        const end = quietHoursEndAfter(prefs, new Date('2026-12-16T22:10:00.000Z')); // 05:10 WIB
        expect(end?.toISOString()).toBe('2026-12-17T00:00:00.000Z');
    });

    it('returns null when quiet hours are off', () => {
        expect(quietHoursEndAfter({ ...prefs, quietHoursEnabled: false }, at)).toBeNull();
    });
});

describe('logUpdateAfterTry', () => {
    const base = { channel: DeliveryChannel.EMAIL, timestamp: at };

    it('marks a success as sent and clears the due time', () => {
        expect(logUpdateAfterTry({ ...base, success: true, messageId: 'm1' }, DeliveryChannel.EMAIL, 0, at))
            .toMatchObject({ status: DeliveryStatus.SENT, externalMessageId: 'm1', nextAttemptAt: null, errorMessage: null });
    });

    it('schedules the next retry after a failure', () => {
        const update = logUpdateAfterTry({ ...base, success: false, error: 'ETIMEDOUT' }, DeliveryChannel.EMAIL, 2, at);
        expect(update.status).toBe(DeliveryStatus.FAILED);
        expect(minutesAfter(update.nextAttemptAt as Date)).toBe(15);
    });

    it('gives up after the last retry', () => {
        expect(logUpdateAfterTry({ ...base, success: false, error: 'ETIMEDOUT' }, DeliveryChannel.EMAIL, 8, at))
            .toMatchObject({ status: DeliveryStatus.PERMANENTLY_FAILED, nextAttemptAt: null });
    });

    it('stops at once on a permanent rejection', () => {
        expect(logUpdateAfterTry({ ...base, success: false, permanent: true, error: '550 5.1.1' }, DeliveryChannel.EMAIL, 0, at))
            .toMatchObject({ status: DeliveryStatus.PERMANENTLY_FAILED, nextAttemptAt: null });
    });

    it('marks a skipped send (email switched off) as not sent on purpose', () => {
        const update = logUpdateAfterTry({ ...base, success: false, skipped: true, error: 'Email notification is disabled' }, DeliveryChannel.EMAIL, 0, at);
        expect(update.status).toBe(DeliveryStatus.PERMANENTLY_FAILED);
        expect(update.errorMessage?.startsWith(SKIPPED_PREFIX)).toBe(true);
        expect(SKIPPED_PREFIX).not.toBe(CANCELLED_PREFIX);
    });
});

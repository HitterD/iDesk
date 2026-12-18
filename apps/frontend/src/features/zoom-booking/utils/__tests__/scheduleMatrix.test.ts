import { describe, expect, it } from 'vitest';
import type { MergedCalendarDay } from '../../hooks/useZoomBooking';
import type { ZoomAccount } from '../../types';
import {
    accountAvailability,
    bookingMatches,
    countForAccount,
    displayWindow,
    accountDayLoad,
    dayLoad,
    formatDuration,
    hourMarks,
    hourWindow,
    indexMergedDays,
    minuteAtFraction,
    nextSlotStart,
    rangeDays,
    rangeQuery,
    shiftDate,
    visibleDays,
} from '../scheduleMatrix';

const booking = (id: string, account: string, start: string, end: string, bookedBy = 'Rina') => ({
    id, title: `Rapat ${id}`, bookedBy, startTime: start, endTime: end, durationMinutes: 60,
    zoomAccountId: account, accountColorHex: '#000', isExternal: false,
});

const day = (date: string, bookings: ReturnType<typeof booking>[], extra: Partial<MergedCalendarDay> = {}) => ({
    date, dayOfWeek: new Date(`${date}T00:00:00`).getDay(), isWorkingDay: true, isBlocked: false,
    // The API repeats a booking in every slot it overlaps.
    slots: [
        { time: '08:00', endTime: '12:00', status: 'BOOKED', isMyBooking: false, bookings },
        { time: '12:00', endTime: '18:00', status: 'BOOKED', isMyBooking: false, bookings },
    ],
    ...extra,
}) as unknown as MergedCalendarDay;

const accounts = [
    { id: 'z1', name: 'Zoom 1', colorHex: '#111' },
    { id: 'z2', name: 'Zoom 2', colorHex: '#222' },
    { id: 'z3', name: 'Zoom 3', colorHex: '#333' },
] as ZoomAccount[];

describe('ranges', () => {
    it('week covers Monday to Sunday and moves a week at a time', () => {
        expect(rangeQuery('week', new Date(2026, 5, 18))).toEqual({ start: '2026-06-15', end: '2026-06-21' });
        expect(rangeQuery('week', shiftDate('week', new Date(2026, 5, 18), -1)).start).toBe('2026-06-08');
    });

    it('day view loads its whole week and moves a day at a time', () => {
        expect(rangeQuery('day', new Date(2026, 5, 18))).toEqual({ start: '2026-06-15', end: '2026-06-21' });
        expect(shiftDate('day', new Date(2026, 5, 21), 1)).toEqual(new Date(2026, 5, 22));
    });

    it('week starts on the Monday of the picked date', () => {
        expect(rangeDays('week', new Date(2026, 5, 21))).toHaveLength(7);
        expect(rangeDays('week', new Date(2026, 5, 21))[0]).toEqual(new Date(2026, 5, 15));
    });

    it('month covers the calendar month', () => {
        expect(rangeQuery('month', new Date(2026, 1, 10))).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    });

    it('shifts a month in the month range', () => {
        expect(rangeQuery('month', shiftDate('month', new Date(2026, 0, 31), 1)).start).toBe('2026-02-01');
    });
});

describe('indexMergedDays', () => {
    it('counts each booking once even though slots repeat it', () => {
        const index = indexMergedDays([day('2026-06-18', [booking('a', 'z1', '09:00', '13:00'), booking('b', 'z1', '14:00', '15:00', 'Saya')])]);
        expect(index.total).toBe(2);
        expect(index.mine).toBe(1);
        expect(countForAccount(index, 'z1')).toBe(2);
        expect(countForAccount(index, 'z1', true)).toBe(1);
        expect(index.byAccount.get('z1')?.get('2026-06-18')?.map((b) => b.id)).toEqual(['a', 'b']);
    });

    it('shows the current user as "Anda"', () => {
        const index = indexMergedDays([day('2026-06-18', [booking('b', 'z1', '14:00', '15:00', 'Saya')])]);
        expect(index.byAccount.get('z1')?.get('2026-06-18')?.[0]).toMatchObject({ isMine: true, bookedBy: 'Anda', start: 840, end: 900 });
    });
});

describe('visibleDays', () => {
    const fortnight = rangeDays('week', new Date(2026, 5, 15)).concat(rangeDays('week', new Date(2026, 5, 22)));

    it('drops weekends that are not working days', () => {
        const days = visibleDays(fortnight, [1, 2, 3, 4, 5], indexMergedDays([]));
        expect(days).toHaveLength(10);
        expect(days.every((d) => d.getDay() !== 0 && d.getDay() !== 6)).toBe(true);
    });

    it('keeps a weekend day that has a meeting', () => {
        const index = indexMergedDays([day('2026-06-20', [booking('s', 'z2', '10:00', '11:00')])]);
        expect(visibleDays(fortnight, [1, 2, 3, 4, 5], index)).toHaveLength(11);
    });
});

describe('displayWindow', () => {
    it('uses the settings window when it is readable', () => {
        expect(displayWindow('08:00', '18:00')).toEqual({ start: 480, end: 1080 });
    });

    it('narrows an almost all-day window to 07.00 to 19.00 but still covers late meetings', () => {
        expect(displayWindow('00:00', '23:59')).toEqual({ start: 420, end: 1140 });
        const index = indexMergedDays([day('2026-06-18', [booking('n', 'z1', '19:30', '21:15')])]);
        expect(displayWindow('00:00', '23:59', index)).toEqual({ start: 420, end: 1320 });
    });
});

describe('slot maths', () => {
    const window = { start: 480, end: 1080 };

    it('rounds a click down to the slot and never past the last slot', () => {
        expect(minuteAtFraction(0, window, 30)).toBe(480);
        expect(minuteAtFraction(0.26, window, 30)).toBe(630);
        expect(minuteAtFraction(1, window, 30)).toBe(1050);
    });

    it('finds the next slot today, or none once the window has closed', () => {
        expect(nextSlotStart(7 * 60, window, 30)).toBe(480);
        expect(nextSlotStart(9 * 60 + 10, window, 30)).toBe(570);
        expect(nextSlotStart(17 * 60 + 40, window, 30)).toBeNull();
    });
});

describe('accountAvailability', () => {
    const window = { start: 480, end: 1080 };
    const index = indexMergedDays([day('2026-06-18', [
        booking('a', 'z1', '09:00', '10:30'),
        booking('b', 'z2', '11:00', '12:00'),
    ])]);

    it('lists free accounts first and says until when each is free or busy', () => {
        const rows = accountAvailability(accounts, index, '2026-06-18', 570, 60, window);
        expect(rows.map((r) => [r.account.id, r.free, r.until])).toEqual([
            ['z2', true, 660],
            ['z3', true, 1080],
            ['z1', false, 630],
        ]);
        expect(rows[2].conflict?.id).toBe('a');
    });

    it('treats back-to-back meetings as free', () => {
        const rows = accountAvailability(accounts, index, '2026-06-18', 630, 30, window);
        expect(rows.find((r) => r.account.id === 'z1')?.free).toBe(true);
    });
});

describe('bookingMatches', () => {
    const [b] = indexMergedDays([day('2026-06-18', [booking('a', 'z1', '09:00', '10:00', 'Budi Santoso')])]).byAccount.get('z1')!.get('2026-06-18')!;

    it('matches title, booker or account name, ignoring case', () => {
        expect(bookingMatches(b, 'Zoom 1', '')).toBe(true);
        expect(bookingMatches(b, 'Zoom 1', 'rapat')).toBe(true);
        expect(bookingMatches(b, 'Zoom 1', 'budi')).toBe(true);
        expect(bookingMatches(b, 'Zoom 1', 'zoom 1')).toBe(true);
        expect(bookingMatches(b, 'Zoom 1', 'tidak ada')).toBe(false);
    });
});

describe('hourMarks', () => {
    it('lists whole hours inside the window, edges left out', () => {
        expect(hourMarks({ start: 7 * 60, end: 18 * 60 })).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((h) => h * 60));
        expect(hourMarks({ start: 7 * 60, end: 18 * 60 }, 3)).toEqual([9, 12, 15].map((h) => h * 60));
        expect(hourMarks({ start: 7 * 60 + 30, end: 10 * 60 + 30 })).toEqual([8, 9, 10].map((h) => h * 60));
    });
});

describe('day load', () => {
    const index = indexMergedDays([day('2026-06-18', [
        booking('a', 'z1', '09:00', '11:00'),
        booking('b', 'z1', '10:00', '12:00'),
        booking('c', 'z2', '06:00', '08:00'),
    ])]);
    const window = { start: 8 * 60, end: 18 * 60 };

    it('counts overlapping bookings once and clips to the window', () => {
        expect(accountDayLoad(index, 'z1', '2026-06-18', window)).toEqual({ count: 2, minutes: 180, fraction: 0.3 });
        expect(accountDayLoad(index, 'z2', '2026-06-18', window)).toMatchObject({ count: 1, minutes: 0 });
        expect(dayLoad(index, ['z1', 'z2', 'z3'], '2026-06-18', window)).toEqual({ count: 3, minutes: 180, fraction: 0.1 });
    });

    it('widens a window to whole hours and writes durations in Indonesian', () => {
        expect(hourWindow({ start: 7 * 60 + 30, end: 17 * 60 + 15 })).toEqual({ start: 420, end: 1080 });
        expect(formatDuration(90)).toBe('1 jam 30 menit');
        expect(formatDuration(120)).toBe('2 jam');
        expect(formatDuration(45)).toBe('45 menit');
    });
});

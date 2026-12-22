import { describe, expect, it } from 'vitest';
import { freeHourGrid, freeLevel, openHourCount } from '../freeHours';
import { indexMergedDays } from '../scheduleMatrix';
import type { MergedCalendarDay } from '../../hooks/useZoomBooking';
import type { ZoomAccount } from '../../types';

const accounts = [1, 2, 3, 4].map((n) => ({ id: `a${n}`, name: `Zoom ${n}` })) as ZoomAccount[];
const window = { start: 8 * 60, end: 12 * 60 };
const bookingWindow = { start: 8 * 60, end: 11 * 60 + 30 };

function day(date: string, bookings: Array<{ id: string; acc: string; start: string; end: string; mine?: boolean }>, extra: Partial<MergedCalendarDay> = {}): MergedCalendarDay {
    return {
        date, dayOfWeek: 1, isWorkingDay: true, isBlocked: false, ...extra,
        slots: bookings.map((b) => ({
            time: b.start, status: 'booked',
            bookings: [{ id: b.id, title: 'Rapat', bookedBy: b.mine ? 'Saya' : 'Rina', startTime: b.start, endTime: b.end, zoomAccountId: b.acc }],
        })),
    } as unknown as MergedCalendarDay;
}

const monday = new Date(2027, 0, 4);
const run = (days: MergedCalendarDay[], now = new Date(2027, 0, 1, 9, 0)) =>
    freeHourGrid({ accounts, index: indexMergedDays(days), days: [monday], window, bookingWindow, step: 30, now, workingDays: [1, 2, 3, 4, 5] }).get('2027-01-04')!;

describe('freeHourGrid', () => {
    it('counts free accounts per hour and marks your own meetings', () => {
        const cells = run([day('2027-01-04', [
            { id: 'x', acc: 'a1', start: '08:00', end: '09:00' },
            { id: 'y', acc: 'a2', start: '08:30', end: '10:00', mine: true },
            { id: 'z', acc: 'a3', start: '08:00', end: '09:00' },
            { id: 'w', acc: 'a4', start: '08:00', end: '09:00' },
        ])]);
        expect(cells.map((c) => [c.hour / 60, c.state, c.free])).toEqual([
            [8, 'full', 0], [9, 'open', 3], [10, 'open', 4], [11, 'open', 4],
        ]);
        expect(cells[0].mine).toBe(true);
        expect(cells[2].mine).toBe(false);
        // 11.00 closes at 11.30, so a pick there books 30 minutes.
        expect(cells[3].length).toBe(30);
        expect(openHourCount(cells)).toBe(3);
    });

    it('starts today at the next slot and closes hours that are over', () => {
        const cells = run([day('2027-01-04', [])], new Date(2027, 0, 4, 9, 10));
        expect(cells[0].state).toBe('past');
        expect(cells[1]).toMatchObject({ state: 'open', pick: 9 * 60 + 30 });
    });

    it('marks blocked days and days off', () => {
        expect(run([day('2027-01-04', [], { isBlocked: true })]).every((c) => c.state === 'blocked')).toBe(true);
        expect(run([day('2027-01-04', [], { isWorkingDay: false })]).every((c) => c.state === 'off')).toBe(true);
    });
});

describe('freeLevel', () => {
    it('reads many from half the accounts up', () => {
        expect(freeLevel({ free: 2, total: 4, state: 'open' })).toBe('many');
        expect(freeLevel({ free: 1, total: 4, state: 'open' })).toBe('few');
        expect(freeLevel({ free: 0, total: 4, state: 'full' })).toBe('none');
    });
});

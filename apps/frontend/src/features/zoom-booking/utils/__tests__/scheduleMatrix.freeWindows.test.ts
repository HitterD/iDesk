import { describe, expect, it } from 'vitest';
import { earliestBookable, freeWindows, lengthFor, type MatrixBooking } from '../scheduleMatrix';

const b = (start: number, end: number): MatrixBooking => ({
    id: `${start}`, title: 't', start, end, startTime: '', endTime: '', isMine: false, bookedBy: 'x', isExternal: false, accountId: 'a',
});
const window = { start: 8 * 60, end: 18 * 60 };

describe('freeWindows', () => {
    it('lists the gaps between meetings inside the booking window', () => {
        expect(freeWindows([b(540, 600), b(780, 870)], window, 480, 30)).toEqual([
            { start: 480, end: 540 }, { start: 600, end: 780 }, { start: 870, end: 1080 },
        ]);
    });
    it('starts at `from` and drops gaps shorter than the minimum', () => {
        expect(freeWindows([b(540, 600), b(615, 1080)], window, 550, 30)).toEqual([]);
    });
    it('handles overlapping meetings', () => {
        expect(freeWindows([b(480, 700), b(600, 660)], window, 480, 30)).toEqual([{ start: 700, end: 1080 }]);
    });
});

describe('earliestBookable / lengthFor', () => {
    it('is the window start on other days and the next step today', () => {
        expect(earliestBookable(window, 30, false, 700)).toBe(480);
        expect(earliestBookable(window, 30, true, 550)).toBe(570);
        expect(earliestBookable(window, 30, true, 1070)).toBeNull();
    });
    it('books an hour when it fits, otherwise the gap rounded to the step', () => {
        expect(lengthFor({ start: 600, end: 780 }, 30)).toBe(60);
        expect(lengthFor({ start: 600, end: 645 }, 30)).toBe(30);
    });
});

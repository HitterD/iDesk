import { describe, expect, it } from 'vitest';
import { countDelta, durationDelta, fmtRate, fmtWorkMinutes, rateDelta, statusLabel } from '../format';
import { lastMonth, monthPeriod, periodDays, periodLabel, presetOf, scopeQuery, thisMonth, wholeMonth } from '../period';

describe('report format helpers', () => {
    it('formats rates and working time the Indonesian way', () => {
        expect(fmtRate(92.68)).toBe('92,7%');
        expect(fmtRate(null)).toBe('—');
        expect(fmtWorkMinutes(0.4)).toBe('<1 mnt');
        expect(fmtWorkMinutes(45)).toBe('45 mnt');
        expect(fmtWorkMinutes(979)).toBe('16,3 jam');
        expect(fmtWorkMinutes(null)).toBe('—');
    });

    it('colours a change by whether it is good news', () => {
        expect(countDelta(139, 130, 'Nov', 'none')).toEqual({ text: '+9 vs Nov', tone: 'neutral' });
        expect(countDelta(5, 9, 'Nov', 'down')).toEqual({ text: '-4 vs Nov', tone: 'good' });
        expect(countDelta(7, 7, 'Nov', 'up')).toEqual({ text: 'sama dengan Nov', tone: 'neutral' });
        expect(rateDelta(92.7, 89.6, 'Nov')).toEqual({ text: '+3,1 poin vs Nov', tone: 'good' });
        expect(rateDelta(80, null, 'Nov')).toEqual({ text: 'belum ada data Nov', tone: 'neutral' });
        expect(durationDelta(600, 672, 'Nov')).toEqual({ text: '-1,2 jam vs Nov', tone: 'good' });
        expect(durationDelta(700, 660, 'Nov')).toEqual({ text: '+40 mnt vs Nov', tone: 'bad' });
    });

    it('names statuses in Indonesian', () => {
        expect(statusLabel('WAITING_VENDOR')).toBe('Tunggu vendor');
        expect(statusLabel('SOMETHING_NEW')).toBe('something new');
    });
});

describe('report periods', () => {
    const now = new Date(2026, 11, 18);

    it('knows this month, last month and the month a range covers', () => {
        expect(thisMonth(now)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
        expect(lastMonth(new Date(2026, 0, 10))).toEqual({ startDate: '2025-12-01', endDate: '2025-12-31' });
        expect(monthPeriod(2, 2028)).toEqual({ startDate: '2028-02-01', endDate: '2028-02-29' });
        expect(wholeMonth({ startDate: '2026-11-01', endDate: '2026-11-30' })).toEqual({ month: 11, year: 2026 });
        expect(wholeMonth({ startDate: '2026-11-01', endDate: '2026-11-18' })).toBeNull();
        expect(presetOf(thisMonth(now), now)).toBe('this-month');
        expect(presetOf(lastMonth(now), now)).toBe('last-month');
        expect(presetOf({ startDate: '2026-10-08', endDate: '2026-10-21' }, now)).toBeNull();
    });

    it('labels and counts a range', () => {
        expect(periodLabel({ startDate: '2026-12-01', endDate: '2026-12-31' })).toBe('Desember 2026');
        expect(periodLabel({ startDate: '2026-10-08', endDate: '2026-10-21' })).toBe('8–21 Okt 2026');
        expect(periodLabel({ startDate: '2026-12-28', endDate: '2027-01-04' })).toBe('28 Des 2026 – 4 Jan 2027');
        expect(periodDays({ startDate: '2026-03-01', endDate: '2026-03-31' })).toBe(31);
    });

    it('builds the shared query with only the scope that is set', () => {
        const p = { startDate: '2026-12-01', endDate: '2026-12-31' };
        expect(scopeQuery(p, null, null)).toBe('startDate=2026-12-01&endDate=2026-12-31');
        expect(scopeQuery(p, 's1', 'ORACLE_DEV')).toBe('startDate=2026-12-01&endDate=2026-12-31&siteId=s1&team=ORACLE_DEV');
    });
});

import { describe, expect, it } from 'vitest';
import { durationHint, isDraftChanged, toDuration, toMinutes, validateDraft, draftFromConfig } from '../slaModel';
import { groupHolidays, hoursError } from '../workHoursModel';

const WORK_DAY = 540;

describe('SLA durations', () => {
    it('shows stored minutes in the largest whole unit', () => {
        expect(toDuration(2160, WORK_DAY)).toEqual({ value: '4', unit: 'day' });
        expect(toDuration(240, WORK_DAY)).toEqual({ value: '4', unit: 'hour' });
        expect(toDuration(90, WORK_DAY)).toEqual({ value: '90', unit: 'minute' });
        expect(toDuration(1440, 1440)).toEqual({ value: '1', unit: 'day' });
    });

    it('converts a typed duration back to minutes, and refuses empty or zero', () => {
        expect(toMinutes({ value: '4', unit: 'day' }, WORK_DAY)).toBe(2160);
        expect(toMinutes({ value: '1,5', unit: 'hour' }, WORK_DAY)).toBe(90);
        expect(toMinutes({ value: '', unit: 'hour' }, WORK_DAY)).toBeNull();
        expect(toMinutes({ value: '0', unit: 'hour' }, WORK_DAY)).toBeNull();
    });

    it('explains working days in working hours', () => {
        expect(durationHint(2160, 'day', true)).toBe('= 36 jam kerja');
        expect(durationHint(5760, 'day', false)).toBe('= 96 jam');
        expect(durationHint(240, 'hour', true)).toBe('');
    });

    it('flags a response target longer than the resolution target', () => {
        const draft = { response: { value: '5', unit: 'day' as const }, resolution: { value: '4', unit: 'day' as const }, businessHoursOnly: true };
        expect(validateDraft(draft, WORK_DAY).response).toMatch(/lebih lama/);
    });

    it('sees no change in a draft made from the saved row', () => {
        const config = { id: 'a', priority: 'LOW', resolutionTimeMinutes: 5400, responseTimeMinutes: 1080, businessHoursOnly: true };
        const draft = draftFromConfig(config, WORK_DAY);
        expect(isDraftChanged(draft, config, WORK_DAY)).toBe(false);
        expect(isDraftChanged({ ...draft, businessHoursOnly: false }, config, WORK_DAY)).toBe(true);
    });
});

describe('working hours and holidays', () => {
    it('needs an end time after the start time and at least one day', () => {
        expect(hoursError({ workDays: [1], start: '17:00', end: '08:00', timezone: 'Asia/Jakarta' })).toMatch(/setelah/);
        expect(hoursError({ workDays: [], start: '08:00', end: '17:00', timezone: 'Asia/Jakarta' })).toMatch(/hari kerja/);
        expect(hoursError({ workDays: [1], start: '08:00', end: '17:00', timezone: 'Asia/Jakarta' })).toBeUndefined();
    });

    it('groups holidays per year, newest first, with earlier years marked past', () => {
        const groups = groupHolidays(['2025-12-25', '2026-01-01', '2026-12-25', '2027-01-01'], new Date(2026, 11, 16));
        expect(groups.map((g) => [g.year, g.dates.length, g.isPast])).toEqual([[2027, 1, false], [2026, 2, false], [2025, 1, true]]);
    });
});

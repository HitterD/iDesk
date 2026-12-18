import { nextScheduledRun } from './scheduled-next-run.util';

// 2026-12-18 is a Friday. 10:15 WIB = 03:15Z.
const NOW = new Date('2026-12-18T03:15:00Z');

describe('nextScheduledRun (WIB)', () => {
  it('daily: later today, or tomorrow once the time has passed', () => {
    expect(nextScheduledRun('DAILY', '16:00', NOW)?.toISOString()).toBe('2026-12-18T09:00:00.000Z');
    expect(nextScheduledRun('DAILY', '08:00', NOW)?.toISOString()).toBe('2026-12-19T01:00:00.000Z');
  });

  it('weekly: the coming Monday', () => {
    expect(nextScheduledRun('WEEKLY', '08:00', NOW)?.toISOString()).toBe('2026-12-21T01:00:00.000Z');
  });

  it('weekly on a Monday after the send time moves a week on', () => {
    const monday = new Date('2026-12-21T02:00:00Z'); // 09:00 WIB
    expect(nextScheduledRun('WEEKLY', '08:00', monday)?.toISOString()).toBe('2026-12-28T01:00:00.000Z');
    expect(nextScheduledRun('WEEKLY', '10:00', monday)?.toISOString()).toBe('2026-12-21T03:00:00.000Z');
  });

  it('monthly: the 1st of next month, across the year end', () => {
    expect(nextScheduledRun('MONTHLY', '07:30', NOW)?.toISOString()).toBe('2027-01-01T00:30:00.000Z');
  });

  it('uses the WIB date near midnight UTC', () => {
    // 2026-12-31T18:00Z is already 1 Jan 01:00 WIB.
    expect(nextScheduledRun('MONTHLY', '07:00', new Date('2026-12-31T18:00:00Z'))?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('returns null for a malformed time', () => {
    expect(nextScheduledRun('DAILY', 'abc', NOW)).toBeNull();
  });
});

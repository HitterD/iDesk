/**
 * When a scheduled report fires next. The cron jobs run in Asia/Jakarta (UTC+7, no daylight saving):
 * DAILY every day, WEEKLY on Mondays, MONTHLY on the 1st, each at sendTime (HH:mm).
 */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONDAY = 1;

export type ScheduleKind = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export function nextScheduledRun(schedule: ScheduleKind, sendTime: string, now: Date = new Date()): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(sendTime ?? '');
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  // Work on a "WIB wall clock" expressed as a UTC date, then shift back.
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d, hour, minute) - WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const d = wib.getUTCDate();

  if (schedule === 'DAILY') {
    const today = at(y, m, d);
    return today.getTime() > now.getTime() ? today : new Date(today.getTime() + DAY_MS);
  }
  if (schedule === 'WEEKLY') {
    const ahead = (MONDAY - wib.getUTCDay() + 7) % 7;
    const candidate = at(y, m, d + ahead);
    return candidate.getTime() > now.getTime() ? candidate : at(y, m, d + ahead + 7);
  }
  if (schedule === 'MONTHLY') {
    const thisMonth = at(y, m, 1);
    return thisMonth.getTime() > now.getTime() ? thisMonth : at(y, m + 1, 1);
  }
  return null;
}

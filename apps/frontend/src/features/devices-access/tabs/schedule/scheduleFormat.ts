/** Dates and times of the "Jadwal Pemasangan" tab, always in WIB for times and as plain days for dates. */
const DAY_MS = 86_400_000;
const WIB_OFFSET_MS = 7 * 3_600_000;

const clock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const longDay = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const dayNumber = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric' });

export const WEEK_DAYS = 7;
export const DAY_NAMES = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const;
export const SUNDAY_INDEX = 6;

export const addDays = (isoDay: string, days: number): string => new Date(Date.parse(`${isoDay}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const asDate = (isoDay: string): Date => new Date(`${isoDay}T00:00:00Z`);

/** The WIB day (YYYY-MM-DD) an instant falls on. */
export const wibDay = (iso: string): string => new Date(Date.parse(iso) + WIB_OFFSET_MS).toISOString().slice(0, 10);

/** "14 – 20 Desember 2026" for the week that starts on the given Monday. */
export const weekLabel = (weekStart: string): string => `${dayNumber.format(asDate(weekStart))} – ${longDay.format(asDate(addDays(weekStart, WEEK_DAYS - 1)))}`;

/** "09:00–11:00", or only the start when the end is unknown. */
export function timeRange(start: string | null, end: string | null): string {
    if (!start) return '-';
    const from = clock.format(new Date(start));
    return end && end !== start ? `${from}–${clock.format(new Date(end))}` : from;
}

const dayLine = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long' });

/** "Senin, 14 Desember, 09:00–11:00" for a booked install. */
export const whenLabel = (start: string | null, end: string | null): string => (start ? `${dayLine.format(new Date(start))}, ${timeRange(start, end)}` : 'Belum ada waktu');

/** The first word of a name, as the chips and the load list show technicians. */
export const firstName = (name: string): string => name.split(' ')[0];

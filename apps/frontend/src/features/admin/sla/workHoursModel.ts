import type { BusinessHoursConfig } from './slaModel';

/** Monday first, as people read a work week. Values follow Date.getDay (0 = Sunday). */
export const WEEK_DAYS = [
    { value: 1, short: 'Sen', label: 'Senin' },
    { value: 2, short: 'Sel', label: 'Selasa' },
    { value: 3, short: 'Rab', label: 'Rabu' },
    { value: 4, short: 'Kam', label: 'Kamis' },
    { value: 5, short: 'Jum', label: 'Jumat' },
    { value: 6, short: 'Sab', label: 'Sabtu' },
    { value: 0, short: 'Min', label: 'Minggu' },
] as const;

export const TIMEZONES = [
    { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
    { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
    { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
    { value: 'Asia/Singapore', label: 'Asia/Singapore' },
    { value: 'UTC', label: 'UTC' },
] as const;

export interface HoursDraft { workDays: number[]; start: string; end: string; timezone: string }

const pad = (n: number) => String(n).padStart(2, '0');
export const minutesToClock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const clockToMinutes = (clock: string) => {
    const [h, m] = clock.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
};

export function hoursDraftFrom(config: BusinessHoursConfig | undefined): HoursDraft {
    return {
        workDays: [...(config?.workDays ?? [1, 2, 3, 4, 5])].sort(),
        start: minutesToClock(config?.startTime ?? 480),
        end: minutesToClock(config?.endTime ?? 1020),
        timezone: config?.timezone || 'Asia/Jakarta',
    };
}

export function hoursError(draft: HoursDraft): string | undefined {
    if (draft.workDays.length === 0) return 'Pilih minimal satu hari kerja';
    const start = clockToMinutes(draft.start);
    const end = clockToMinutes(draft.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Isi jam mulai dan jam selesai';
    if (end <= start) return 'Jam selesai harus setelah jam mulai';
    return undefined;
}

export function isHoursChanged(draft: HoursDraft, config: BusinessHoursConfig | undefined): boolean {
    return JSON.stringify(draft) !== JSON.stringify(hoursDraftFrom(config));
}

/** "9 jam" or "8,5 jam" per working day. */
export function hoursPerDayText(draft: HoursDraft): string {
    const span = clockToMinutes(draft.end) - clockToMinutes(draft.start);
    if (!Number.isFinite(span) || span <= 0) return '';
    const h = span / 60;
    return `${Number.isInteger(h) ? h : h.toFixed(1).replace('.', ',')} jam per hari`;
}

export interface HolidayYear { year: number; dates: string[]; isPast: boolean }

/** Holidays grouped per year, newest year first; years before this one are marked past. */
export function groupHolidays(dates: string[], today: Date): HolidayYear[] {
    const byYear = new Map<number, string[]>();
    for (const d of [...dates].sort()) {
        const y = Number(d.slice(0, 4));
        byYear.set(y, [...(byYear.get(y) ?? []), d]);
    }
    return [...byYear.entries()]
        .sort(([a], [b]) => b - a)
        .map(([year, list]) => ({ year, dates: list, isPast: year < today.getFullYear() }));
}

export const todayKey = (today: Date) => `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

export const holidayLabel = (date: string) =>
    new Date(`${date}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Pure helpers for the all-accounts schedule matrix (Zoom Calendar).
 *
 * Times are handled as minutes after midnight so blocks, free gaps and click
 * positions share one unit.
 */
import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, startOfMonth, startOfWeek } from 'date-fns';
import type { MergedCalendarDay } from '../hooks/useZoomBooking';
import type { ZoomAccount } from '../types';

/** `day`: hour-by-hour timeline of one day; `week` / `month`: how full each account is per day. */
export type MatrixRange = 'day' | 'week' | 'month';

export const MATRIX_RANGES: readonly MatrixRange[] = ['day', 'week', 'month'];
export const DEFAULT_MATRIX_RANGE: MatrixRange = 'day';
const DAYS_IN_WEEK = 7;
const WEEK_STARTS_ON = 1 as const;
const MINUTES_PER_DAY = 24 * 60;

/** Shown when settings are still loading, or when the settings window is nearly the whole day. */
export const FALLBACK_WINDOW = { start: 7 * 60, end: 19 * 60 };
/** A settings window longer than this is too wide to read in a cell; the matrix narrows it. */
const MAX_READABLE_WINDOW_MINUTES = 14 * 60;
export const DEFAULT_STEP_MINUTES = 30;

export interface TimeWindow {
    start: number;
    end: number;
}

export interface MatrixBooking {
    id: string;
    title: string;
    start: number;
    end: number;
    startTime: string;
    endTime: string;
    isMine: boolean;
    bookedBy: string;
    isExternal: boolean;
    accountId: string;
}

export interface MatrixDayInfo {
    date: string;
    isWorkingDay: boolean;
    isBlocked: boolean;
}

export interface MatrixIndex {
    /** accountId -> date -> bookings sorted by start */
    byAccount: Map<string, Map<string, MatrixBooking[]>>;
    days: Map<string, MatrixDayInfo>;
    total: number;
    mine: number;
}

export function toMinutes(hhmm: string | undefined | null): number {
    if (!hhmm) return 0;
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return 0;
    return h * 60 + m;
}

export function fromMinutes(total: number): string {
    const clamped = Math.max(0, Math.min(MINUTES_PER_DAY - 1, Math.round(total)));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "13:30" -> "13.30", the Indonesian way of writing a time. */
export function formatClock(total: number): string {
    return fromMinutes(total).replace(':', '.');
}

export function isMatrixRange(value: string | null | undefined): value is MatrixRange {
    return value === 'day' || value === 'week' || value === 'month';
}

/** First and last day the range covers around `date`. The day view loads its whole week for the date strip. */
export function rangeBounds(range: MatrixRange, date: Date): { start: Date; end: Date } {
    if (range === 'month') return { start: startOfMonth(date), end: endOfMonth(date) };
    const start = startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON });
    return { start, end: addDays(start, DAYS_IN_WEEK - 1) };
}

export function rangeDays(range: MatrixRange, date: Date): Date[] {
    return eachDayOfInterval(rangeBounds(range, date));
}

export function rangeQuery(range: MatrixRange, date: Date): { start: string; end: string } {
    const { start, end } = rangeBounds(range, date);
    return { start: format(start, 'yyyy-MM-dd'), end: format(end, 'yyyy-MM-dd') };
}

/** Day view moves a day at a time, week view a week, month view a month. */
export function shiftDate(range: MatrixRange, date: Date, delta: number): Date {
    if (range === 'month') return addMonths(date, delta);
    return addDays(date, range === 'day' ? delta : delta * DAYS_IN_WEEK);
}

/** Group the merged calendar (one entry per booking per slot) into bookings per account per day. */
export function indexMergedDays(mergedDays: MergedCalendarDay[] | undefined): MatrixIndex {
    const byAccount = new Map<string, Map<string, MatrixBooking[]>>();
    const days = new Map<string, MatrixDayInfo>();
    const seen = new Set<string>();
    let mine = 0;

    for (const day of mergedDays ?? []) {
        days.set(day.date, { date: day.date, isWorkingDay: day.isWorkingDay, isBlocked: day.isBlocked });
        for (const slot of day.slots) {
            for (const b of slot.bookings) {
                if (seen.has(b.id)) continue;
                seen.add(b.id);
                const startTime = (b.startTime || slot.time).slice(0, 5);
                const start = toMinutes(startTime);
                const end = b.endTime ? toMinutes(b.endTime) : start + (b.durationMinutes || 60);
                const isMine = b.bookedBy === 'Saya';
                if (isMine) mine += 1;
                const byDate = byAccount.get(b.zoomAccountId) ?? new Map<string, MatrixBooking[]>();
                byAccount.set(b.zoomAccountId, byDate);
                const list = byDate.get(day.date) ?? [];
                byDate.set(day.date, list);
                list.push({
                    id: b.id,
                    title: b.title,
                    start,
                    end: Math.max(end, start + 1),
                    startTime,
                    endTime: fromMinutes(end),
                    isMine,
                    bookedBy: isMine ? 'Anda' : b.bookedBy || 'Pengguna',
                    isExternal: Boolean(b.isExternal),
                    accountId: b.zoomAccountId,
                });
            }
        }
    }
    for (const byDate of byAccount.values()) {
        for (const list of byDate.values()) list.sort((a, b) => a.start - b.start);
    }
    return { byAccount, days, total: seen.size, mine };
}

export function bookingsOf(index: MatrixIndex, accountId: string, date: string): MatrixBooking[] {
    return index.byAccount.get(accountId)?.get(date) ?? [];
}

export function countForAccount(index: MatrixIndex, accountId: string, onlyMine = false): number {
    let n = 0;
    for (const list of index.byAccount.get(accountId)?.values() ?? []) {
        n += onlyMine ? list.filter((b) => b.isMine).length : list.length;
    }
    return n;
}

/**
 * Days to draw: non-working days (per settings) are dropped unless something is booked on them.
 * Blocked days stay, so people can see why they can't book.
 */
export function visibleDays(days: Date[], workingDays: number[], index: MatrixIndex): Date[] {
    return days.filter((d) => {
        if (workingDays.includes(d.getDay())) return true;
        const date = format(d, 'yyyy-MM-dd');
        for (const byDate of index.byAccount.values()) {
            if ((byDate.get(date)?.length ?? 0) > 0) return true;
        }
        return false;
    });
}

/**
 * Hours the cells draw. Uses the booking window from settings; when that window is
 * nearly the whole day, narrows to 07.00–19.00 but still widens to cover every booking.
 */
export function displayWindow(
    settingsStart: string | undefined,
    settingsEnd: string | undefined,
    index?: MatrixIndex,
): TimeWindow {
    const hasSettings = Boolean(settingsStart && settingsEnd);
    const start = hasSettings ? toMinutes(settingsStart) : FALLBACK_WINDOW.start;
    const end = hasSettings ? toMinutes(settingsEnd) : FALLBACK_WINDOW.end;
    if (end > start && end - start <= MAX_READABLE_WINDOW_MINUTES) return { start, end };

    let lo = FALLBACK_WINDOW.start;
    let hi = FALLBACK_WINDOW.end;
    for (const byDate of index?.byAccount.values() ?? []) {
        for (const list of byDate.values()) {
            for (const b of list) {
                lo = Math.min(lo, Math.floor(b.start / 60) * 60);
                hi = Math.max(hi, Math.ceil(b.end / 60) * 60);
            }
        }
    }
    return { start: Math.max(0, lo), end: Math.min(MINUTES_PER_DAY, hi) };
}

/** Where a minute falls in the window, 0..1. */
export function fractionOf(minute: number, window: TimeWindow): number {
    const span = window.end - window.start;
    if (span <= 0) return 0;
    return Math.max(0, Math.min(1, (minute - window.start) / span));
}

/** The window widened to whole hours, so the day view can draw one column per hour. */
export function hourWindow(window: TimeWindow): TimeWindow {
    const start = Math.floor(window.start / 60) * 60;
    const end = Math.max(start + 60, Math.ceil(window.end / 60) * 60);
    return { start, end: Math.min(MINUTES_PER_DAY, end) };
}

/** Minutes of `list` that fall inside the window, overlaps counted once. */
function bookedMinutes(list: MatrixBooking[], window: TimeWindow): number {
    let total = 0;
    let reach = window.start;
    for (const b of [...list].sort((x, y) => x.start - y.start)) {
        const from = Math.max(b.start, reach);
        const to = Math.min(b.end, window.end);
        if (to > from) total += to - from;
        reach = Math.max(reach, Math.min(b.end, window.end));
    }
    return total;
}

export interface DayLoad {
    count: number;
    minutes: number;
    /** 0..1 of the window. */
    fraction: number;
}

/** How full one account is on one day. */
export function accountDayLoad(index: MatrixIndex, accountId: string, date: string, window: TimeWindow): DayLoad {
    const list = bookingsOf(index, accountId, date);
    const minutes = bookedMinutes(list, window);
    const span = Math.max(1, window.end - window.start);
    return { count: list.length, minutes, fraction: Math.min(1, minutes / span) };
}

/** How full all accounts together are on one day. */
export function dayLoad(index: MatrixIndex, accountIds: string[], date: string, window: TimeWindow): DayLoad {
    let count = 0;
    let minutes = 0;
    for (const id of accountIds) {
        const load = accountDayLoad(index, id, date, window);
        count += load.count;
        minutes += load.minutes;
    }
    const span = Math.max(1, (window.end - window.start) * Math.max(1, accountIds.length));
    return { count, minutes, fraction: Math.min(1, minutes / span) };
}

/** "1 jam 30 menit", "45 menit". */
export function formatDuration(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    if (h && m) return `${h} jam ${m} menit`;
    if (h) return `${h} jam`;
    return `${m} menit`;
}

/** Whole hours inside the window (edges left out), every `everyHours` counted from midnight. */
export function hourMarks(window: TimeWindow, everyHours = 1): number[] {
    const marks: number[] = [];
    const step = Math.max(1, Math.round(everyHours)) * 60;
    for (let m = Math.ceil((window.start + 1) / step) * step; m < window.end; m += step) marks.push(m);
    return marks;
}

/** The slot start under a click at `fraction` of the cell width, floored to the step. */
export function minuteAtFraction(fraction: number, window: TimeWindow, step = DEFAULT_STEP_MINUTES): number {
    const raw = window.start + Math.max(0, Math.min(1, fraction)) * (window.end - window.start);
    const floored = window.start + Math.floor((raw - window.start) / step) * step;
    return Math.min(floored, window.end - step);
}

/** Next step boundary at or after `now`; null when the window has closed today. */
export function nextSlotStart(nowMinutes: number, window: TimeWindow, step = DEFAULT_STEP_MINUTES): number | null {
    if (nowMinutes < window.start) return window.start;
    const next = window.start + Math.ceil((nowMinutes - window.start) / step) * step;
    return next + step <= window.end ? next : null;
}

export function overlaps(b: MatrixBooking, start: number, end: number): boolean {
    return b.start < end && b.end > start;
}

export interface AccountAvailability {
    account: ZoomAccount;
    free: boolean;
    /** Free: minute the next booking starts (or the window end). Busy: minute the blocking booking ends. */
    until: number;
    /** Busy: the booking in the way. */
    conflict?: MatrixBooking;
}

/** Every account's availability for [start, start + duration) on `date`, free ones first in account order. */
export function accountAvailability(
    accounts: ZoomAccount[],
    index: MatrixIndex,
    date: string,
    start: number,
    duration: number,
    window: TimeWindow,
): AccountAvailability[] {
    const end = start + duration;
    const rows = accounts.map((account): AccountAvailability => {
        const list = bookingsOf(index, account.id, date);
        const conflict = list.find((b) => overlaps(b, start, end));
        if (conflict) {
            const lastEnd = list.filter((b) => overlaps(b, start, end)).reduce((m, b) => Math.max(m, b.end), conflict.end);
            return { account, free: false, until: lastEnd, conflict };
        }
        const next = list.find((b) => b.start >= end);
        return { account, free: true, until: next ? next.start : window.end };
    });
    return [...rows.filter((r) => r.free), ...rows.filter((r) => !r.free)];
}

/** Text a search matches against: title, who booked it, and the account name. */
export function bookingMatches(b: MatrixBooking, accountName: string, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [b.title, b.bookedBy, accountName].some((s) => s.toLowerCase().includes(q));
}

/** Gaps of at least `minLength` minutes between `bookings` inside `window`, starting no earlier than `from`. */
export function freeWindows(bookings: MatrixBooking[], window: TimeWindow, from: number, minLength: number): TimeWindow[] {
    const out: TimeWindow[] = [];
    let cursor = Math.max(window.start, from);
    for (const b of [...bookings].sort((x, y) => x.start - y.start)) {
        if (b.end <= cursor) continue;
        if (b.start - cursor >= minLength) out.push({ start: cursor, end: Math.min(b.start, window.end) });
        cursor = Math.max(cursor, b.end);
        if (cursor >= window.end) break;
    }
    if (window.end - cursor >= minLength) out.push({ start: cursor, end: window.end });
    return out.filter((w) => w.end - w.start >= minLength);
}

/** Earliest bookable minute on a day: the booking window's start, or the next step from now when that day is today. */
export function earliestBookable(window: TimeWindow, step: number, isToday: boolean, nowMinute: number): number | null {
    if (!isToday) return window.start;
    return nextSlotStart(nowMinute, window, step);
}

/** A booking length that fits a free gap: an hour when it fits, otherwise the gap rounded down to the step. */
export function lengthFor(gap: TimeWindow, step: number, preferred = 60): number {
    const len = gap.end - gap.start;
    return len >= preferred ? preferred : Math.max(step, Math.floor(len / step) * step);
}

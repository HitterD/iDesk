/**
 * "Jam Kosong" for people who book Zoom: how many accounts are free each hour.
 *
 * Requesters never pick an account (the server assigns one), so this view counts
 * free accounts per hour instead of drawing each account's meetings.
 */
import { format, isBefore, isSameDay, startOfDay } from 'date-fns';
import type { ZoomAccount } from '../types';
import {
    accountAvailability,
    bookingsOf,
    nextSlotStart,
    type MatrixIndex,
    type TimeWindow,
} from './scheduleMatrix';

export type FreeHourState = 'open' | 'full' | 'past' | 'closed' | 'blocked' | 'off';

export interface FreeHourCell {
    /** yyyy-MM-dd */
    date: string;
    /** Start of the hour row, minutes after midnight. */
    hour: number;
    /** Start time a click books: the hour itself, or the next slot when the hour has already begun today. */
    pick: number;
    /** Minutes booked when picked: an hour, shorter when the booking window closes sooner. */
    length: number;
    free: number;
    total: number;
    state: FreeHourState;
    /** You already have a meeting during this hour. */
    mine: boolean;
}

export interface FreeHoursInput {
    accounts: ZoomAccount[];
    index: MatrixIndex;
    days: Date[];
    /** Hour rows to draw (whole hours). */
    window: TimeWindow;
    /** When booking is allowed, from settings. */
    bookingWindow: TimeWindow;
    step: number;
    now: Date;
    workingDays: number[];
}

const HOUR = 60;

export function freeHourRows(window: TimeWindow): number[] {
    const rows: number[] = [];
    for (let m = window.start; m < window.end; m += HOUR) rows.push(m);
    return rows;
}

/** One cell per day per hour: free account count and whether it can be picked. */
export function freeHourGrid(input: FreeHoursInput): Map<string, FreeHourCell[]> {
    const { accounts, index, days, window, bookingWindow, step, now, workingDays } = input;
    const out = new Map<string, FreeHourCell[]>();
    const today = startOfDay(now);
    const nowMinute = now.getHours() * 60 + now.getMinutes();
    const total = accounts.length;

    for (const day of days) {
        const date = format(day, 'yyyy-MM-dd');
        const info = index.days.get(date);
        const isToday = isSameDay(day, today);
        const isPastDay = isBefore(day, today);
        const blocked = Boolean(info?.isBlocked);
        const off = info ? !info.isWorkingDay : !workingDays.includes(day.getDay());
        const cells: FreeHourCell[] = [];

        for (const hour of freeHourRows(window)) {
            const hourEnd = hour + HOUR;
            const mine = accounts.some((a) => bookingsOf(index, a.id, date).some((b) => b.isMine && b.start < hourEnd && b.end > hour));
            const base = { date, hour, pick: hour, length: HOUR, free: 0, total, mine };

            if (blocked) { cells.push({ ...base, state: 'blocked' }); continue; }
            if (off) { cells.push({ ...base, state: 'off' }); continue; }

            const opensAt = Math.max(hour, bookingWindow.start);
            const closesAt = Math.min(hourEnd, bookingWindow.end);
            if (closesAt - opensAt < step) { cells.push({ ...base, state: 'closed' }); continue; }

            let pick = opensAt;
            if (isPastDay) { cells.push({ ...base, state: 'past' }); continue; }
            if (isToday) {
                const next = nextSlotStart(nowMinute, bookingWindow, step);
                if (next === null || next >= closesAt) { cells.push({ ...base, state: 'past' }); continue; }
                pick = Math.max(pick, next);
            }

            const length = Math.min(HOUR, bookingWindow.end - pick);
            const free = accountAvailability(accounts, index, date, pick, length, bookingWindow).filter((r) => r.free).length;
            cells.push({ ...base, pick, length, free, state: free > 0 ? 'open' : 'full' });
        }
        out.set(date, cells);
    }
    return out;
}

/** Hours a day still has with at least one free account. */
export function openHourCount(cells: FreeHourCell[] | undefined): number {
    return (cells ?? []).filter((c) => c.state === 'open').length;
}

/** "Banyak kosong" from half the accounts up, "Tinggal sedikit" below that, "Penuh" at none. */
export function freeLevel(cell: Pick<FreeHourCell, 'free' | 'total' | 'state'>): 'many' | 'few' | 'none' {
    if (cell.state !== 'open' || cell.free <= 0) return 'none';
    return cell.free * 2 >= Math.max(1, cell.total) ? 'many' : 'few';
}

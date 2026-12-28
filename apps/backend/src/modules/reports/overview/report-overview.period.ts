import { BadRequestException } from '@nestjs/common';
import { wibEndOfDate, wibStartOfDate } from '../../../shared/core/utils/wib-date.util';
import { localDateKey } from '../../sla-config/business-hours.calc';
import type { OverviewPeriod } from './report-overview.types';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** Longest range a report may cover, in days. */
export const MAX_OVERVIEW_DAYS = 366;

export type ResolvedPeriod = OverviewPeriod & { start: Date; end: Date };

const pad = (n: number) => String(n).padStart(2, '0');
const parts = (key: string) => key.split('-').map(Number) as [number, number, number];
export const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const shiftKey = (key: string, days: number) =>
    new Date(new Date(`${key}T12:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

function isWholeMonth(startKey: string, endKey: string): boolean {
    const [ys, ms, ds] = parts(startKey);
    const [ye, me, de] = parts(endKey);
    return ds === 1 && ys === ye && ms === me && de === lastDayOf(ye, me);
}

export const quarterOf = (month: number) => Math.ceil(month / 3);

function isWholeQuarter(startKey: string, endKey: string): boolean {
    const [ys, ms, ds] = parts(startKey);
    const [ye, me, de] = parts(endKey);
    return ds === 1 && (ms - 1) % 3 === 0 && ys === ye && me === ms + 2 && de === lastDayOf(ye, me);
}

/** What a date range is called: one calendar month, one calendar quarter (Q4 = Oct-Dec) or any other range. */
export type PeriodKind = 'month' | 'quarter' | 'range';
export function periodKind(startKey: string, endKey: string): PeriodKind {
    if (isWholeMonth(startKey, endKey)) return 'month';
    return isWholeQuarter(startKey, endKey) ? 'quarter' : 'range';
}

/**
 * Whether a range is longer than one month, not merely across a month boundary: it ends after the day
 * before the same date a month later. 15 Nov–14 Des and 28 Des–3 Jan are not; 15 Nov–15 Des is.
 */
export function isLongerThanOneMonth(startKey: string, endKey: string): boolean {
    const [y, m, d] = parts(startKey);
    if (d === 1) return endKey > `${y}-${pad(m)}-${pad(lastDayOf(y, m))}`;
    const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
    return endKey > `${ny}-${pad(nm)}-${pad(Math.min(d - 1, lastDayOf(ny, nm)))}`;
}

function rangeLabel(startKey: string, endKey: string): { label: string; shortLabel: string } {
    const [ys, ms, ds] = parts(startKey);
    const [ye, me, de] = parts(endKey);
    if (isWholeMonth(startKey, endKey)) return { label: `${MONTHS[ms - 1]} ${ys}`, shortLabel: MONTHS_SHORT[ms - 1] };
    if (isWholeQuarter(startKey, endKey)) {
        return { label: `Kuartal ${quarterOf(ms)} ${ys} (${MONTHS_SHORT[ms - 1]}–${MONTHS_SHORT[me - 1]})`, shortLabel: `Kuartal ${quarterOf(ms)}` };
    }
    if (startKey === endKey) return { label: `${ds} ${MONTHS_SHORT[ms - 1]} ${ys}`, shortLabel: `${ds} ${MONTHS_SHORT[ms - 1]}` };
    if (ys === ye && ms === me) {
        return { label: `${ds}–${de} ${MONTHS_SHORT[ms - 1]} ${ys}`, shortLabel: `${ds}–${de} ${MONTHS_SHORT[ms - 1]}` };
    }
    const sameYear = ys === ye;
    return {
        label: `${ds} ${MONTHS_SHORT[ms - 1]}${sameYear ? '' : ` ${ys}`} – ${de} ${MONTHS_SHORT[me - 1]} ${ye}`,
        shortLabel: `${ds} ${MONTHS_SHORT[ms - 1]} – ${de} ${MONTHS_SHORT[me - 1]}`,
    };
}

function make(startKey: string, endKey: string): ResolvedPeriod {
    return { startDate: startKey, endDate: endKey, start: wibStartOfDate(startKey), end: wibEndOfDate(endKey), ...rangeLabel(startKey, endKey) };
}

/** The quarter before a whole quarter; while that quarter is running, only up to the same month and day of it. */
function previousQuarter(startDate: string, endDate: string, asOf: Date): ResolvedPeriod {
    const [y, m] = parts(startDate);
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 10 : m - 3;
    const startKey = `${py}-${pad(pm)}-01`;
    const todayKey = localDateKey(asOf, 'Asia/Jakarta');
    if (todayKey < startDate || todayKey >= endDate) return make(startKey, `${py}-${pad(pm + 2)}-${pad(lastDayOf(py, pm + 2))}`);
    const [, todayMonth, todayDay] = parts(todayKey);
    const month = pm + (todayMonth - m);
    const previous = make(startKey, `${py}-${pad(month)}-${pad(Math.min(todayDay, lastDayOf(py, month)))}`);
    return { ...previous, shortLabel: `Kuartal ${quarterOf(pm)}` };
}

/**
 * The report period and the one it is compared with. A whole calendar month or quarter compares
 * with the one before (only its first days while it is still running); any other range compares
 * with the same number of days just before it.
 */
export function resolveOverviewPeriods(startDate: string, endDate: string, asOf: Date = new Date()): { period: ResolvedPeriod; previous: ResolvedPeriod } {
    if (!DATE_ONLY.test(startDate ?? '') || !DATE_ONLY.test(endDate ?? '')) {
        throw new BadRequestException('startDate dan endDate wajib berformat YYYY-MM-DD');
    }
    if (endDate < startDate) throw new BadRequestException('endDate tidak boleh sebelum startDate');
    const days = Math.round((new Date(`${endDate}T12:00:00Z`).getTime() - new Date(`${startDate}T12:00:00Z`).getTime()) / DAY_MS) + 1;
    if (Number.isNaN(days)) throw new BadRequestException('Tanggal laporan tidak valid');
    if (days > MAX_OVERVIEW_DAYS) throw new BadRequestException(`Rentang laporan maksimal ${MAX_OVERVIEW_DAYS} hari`);

    const period = make(startDate, endDate);
    if (isWholeQuarter(startDate, endDate)) return { period, previous: previousQuarter(startDate, endDate, asOf) };
    if (isWholeMonth(startDate, endDate)) {
        const [y, m] = parts(startDate);
        const py = m === 1 ? y - 1 : y;
        const pm = m === 1 ? 12 : m - 1;
        // A month still in progress compares with the same days of the month before, so 18 days
        // are not set against a whole month.
        const todayKey = localDateKey(asOf, 'Asia/Jakarta');
        if (todayKey >= startDate && todayKey < endDate) {
            const upTo = Math.min(parts(todayKey)[2], lastDayOf(py, pm));
            const previous = make(`${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(upTo)}`);
            // Cards still say "vs Nov"; the full label names the days compared.
            return { period, previous: { ...previous, shortLabel: MONTHS_SHORT[pm - 1] } };
        }
        return { period, previous: make(`${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(lastDayOf(py, pm))}`) };
    }
    return { period, previous: make(shiftKey(startDate, -days), shiftKey(startDate, -1)) };
}

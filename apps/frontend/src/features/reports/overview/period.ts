import { localIsoDate } from '@/features/dashboard/components/dashboardChart';

/** Report period on the page: one date range for every tab and export. */
export interface ReportPeriod { startDate: string; endDate: string }

export const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** Same cap as the backend (MAX_OVERVIEW_DAYS). */
export const MAX_PERIOD_DAYS = 366;
const DAY_MS = 86_400_000;

export function monthPeriod(month: number, year: number): ReportPeriod {
    return { startDate: localIsoDate(new Date(year, month - 1, 1)), endDate: localIsoDate(new Date(year, month, 0)) };
}
export const thisMonth = (now: Date = new Date()): ReportPeriod => monthPeriod(now.getMonth() + 1, now.getFullYear());
export const lastMonth = (now: Date = new Date()): ReportPeriod => {
    const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return monthPeriod(d.getMonth() + 1, d.getFullYear());
};

/** Calendar quarters: Q1 is January to March, Q4 October to December. */
export function quarterPeriod(quarter: number, year: number): ReportPeriod {
    return { startDate: monthPeriod(quarter * 3 - 2, year).startDate, endDate: monthPeriod(quarter * 3, year).endDate };
}
export const thisQuarter = (now: Date = new Date()): ReportPeriod => quarterPeriod(Math.floor(now.getMonth() / 3) + 1, now.getFullYear());
export const lastQuarter = (now: Date = new Date()): ReportPeriod => thisQuarter(new Date(now.getFullYear(), now.getMonth() - 3, 1));

const parts = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; };

/** The month a period covers in full, or null for any other range. */
export function wholeMonth(p: ReportPeriod): { month: number; year: number } | null {
    const s = parts(p.startDate);
    if (s.d !== 1) return null;
    return monthPeriod(s.m, s.y).endDate === p.endDate ? { month: s.m, year: s.y } : null;
}

/** The calendar quarter a period covers in full, or null for any other range. */
export function wholeQuarter(p: ReportPeriod): { quarter: number; year: number } | null {
    const { y, m } = parts(p.startDate);
    const quarter = Math.ceil(m / 3);
    const full = quarterPeriod(quarter, y);
    return full.startDate === p.startDate && full.endDate === p.endDate ? { quarter, year: y } : null;
}

export function periodDays(p: ReportPeriod): number {
    const s = parts(p.startDate);
    const e = parts(p.endDate);
    return Math.round((Date.UTC(e.y, e.m - 1, e.d) - Date.UTC(s.y, s.m - 1, s.d)) / DAY_MS) + 1;
}

/** "Desember 2026", "Kuartal 4 2026 (Okt–Des)", "8–21 Okt 2026", "28 Sep – 4 Okt 2026". */
export function periodLabel(p: ReportPeriod): string {
    const month = wholeMonth(p);
    if (month) return `${MONTHS_ID[month.month - 1]} ${month.year}`;
    const q = wholeQuarter(p);
    if (q) return `Kuartal ${q.quarter} ${q.year} (${MONTHS_SHORT[q.quarter * 3 - 3]}–${MONTHS_SHORT[q.quarter * 3 - 1]})`;
    const s = parts(p.startDate);
    const e = parts(p.endDate);
    const end = `${e.d} ${MONTHS_SHORT[e.m - 1]} ${e.y}`;
    if (s.y === e.y && s.m === e.m) return s.d === e.d ? end : `${s.d}–${end}`;
    return `${s.d} ${MONTHS_SHORT[s.m - 1]}${s.y === e.y ? '' : ` ${s.y}`} – ${end}`;
}

export type PeriodPreset = 'this-month' | 'last-month' | 'this-quarter' | 'last-quarter' | null;
const PRESETS = [['this-month', thisMonth], ['last-month', lastMonth], ['this-quarter', thisQuarter], ['last-quarter', lastQuarter]] as const;
export function presetOf(p: ReportPeriod, now: Date = new Date()): PeriodPreset {
    const found = PRESETS.find(([, of]) => of(now).startDate === p.startDate && of(now).endDate === p.endDate);
    return found ? found[0] : null;
}

/** File and menu name of the summary workbook for a period; the backend names its download the same way. */
export function summaryExcel(p: ReportPeriod): { file: string; name: string } {
    const month = wholeMonth(p);
    if (month) return { file: `monthly-report-${month.month}-${month.year}.xlsx`, name: 'bulanan' };
    const q = wholeQuarter(p);
    if (q) return { file: `quarterly-report-q${q.quarter}-${q.year}.xlsx`, name: 'kuartalan' };
    return { file: `period-report-${p.startDate}-to-${p.endDate}.xlsx`, name: 'periode' };
}

/** Query string of the scope every report call shares. */
export function scopeQuery(p: ReportPeriod, siteId: string | null, team: string | null): string {
    const q = new URLSearchParams({ startDate: p.startDate, endDate: p.endDate });
    if (siteId) q.set('siteId', siteId);
    if (team) q.set('team', team);
    return q.toString();
}

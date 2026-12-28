import { periodKind, quarterOf, type ResolvedPeriod } from '../overview/report-overview.period';

/** Titles and file names of the report workbooks, by what the period is: a month, a quarter or a range. */

const yearOf = (period: ResolvedPeriod) => Number(period.startDate.slice(0, 4));
const monthOf = (period: ResolvedPeriod) => Number(period.startDate.slice(5, 7));

/** The period as a title ends: "DESEMBER 2026", "KUARTAL 4 2026" or "1 OKT – 28 DES 2026". */
function titlePeriod(period: ResolvedPeriod): string {
    if (periodKind(period.startDate, period.endDate) === 'quarter') return `KUARTAL ${quarterOf(monthOf(period))} ${yearOf(period)}`;
    return period.label.toUpperCase();
}

const SUMMARY_TITLES = {
    month: 'LAPORAN EKSEKUTIF BULANAN (MONTHLY REPORT)',
    quarter: 'LAPORAN EKSEKUTIF KUARTALAN (QUARTERLY REPORT)',
    range: 'LAPORAN EKSEKUTIF PERIODE (PERIOD REPORT)',
} as const;

export function summaryTitle(period: ResolvedPeriod): string {
    return `${SUMMARY_TITLES[periodKind(period.startDate, period.endDate)]} — ${titlePeriod(period)}`;
}

export function summaryFilename(period: ResolvedPeriod): string {
    const kind = periodKind(period.startDate, period.endDate);
    if (kind === 'month') return `monthly-report-${monthOf(period)}-${yearOf(period)}.xlsx`;
    if (kind === 'quarter') return `quarterly-report-q${quarterOf(monthOf(period))}-${yearOf(period)}.xlsx`;
    return `period-report-${period.startDate}-to-${period.endDate}.xlsx`;
}

export function agentsTitle(period: ResolvedPeriod): string {
    return `LAPORAN KINERJA TEKNISI (TECHNICIAN PERFORMANCE) — ${titlePeriod(period)}`;
}

export function agentsFilename(period: ResolvedPeriod): string {
    return `kinerja-teknisi_${period.startDate}_${period.endDate}.xlsx`;
}

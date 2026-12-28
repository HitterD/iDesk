import * as ExcelJS from 'exceljs';
import {
    EXCEL_COLORS,
    EXCEL_STYLES,
    allThinBorders,
    applyCellStyle,
    drawCorporateExcelHeader,
    drawExecutiveInsightsSection,
    drawExecutiveKpiCards,
} from '../utils/excel-styles.util';
import { fmtPeriod, fmtPct, REPORT_COHORT } from '../generators/report-pdf-canvas';
import { fmtWorkDuration } from '../overview/report-overview.format';
import type { OverviewKpis, OverviewMonthRow } from '../overview/report-overview.types';
import type { BusinessSchedule } from '../../sla-config/business-hours.calc';
import { generateExecutiveInsights } from '../utils/executive-insights.util';
import {
    PRIORITY_REPORT_ORDER,
    type PrioritySlaSummaryRow,
    type SlaConfigSummaryInput,
    fmtSlaTargetDuration,
    priorityReportLabel,
} from '../utils/sla-report.util';

export interface MonthlyDashboardSheetOptions {
    title: string;
    /** "Desember 2026", "Kuartal 4 2026 (Okt–Des)" or "1 Okt – 28 Des 2026". */
    periodLabel: string;
    startDate: Date;
    endDate: Date;
    scopeLabel: string;
    kpis: Pick<OverviewKpis, 'created' | 'resolved' | 'cancelled' | 'eligible' | 'pending' | 'resolutionRate' | 'avgResolutionMinutes'>;
    /** Empty for a single month: the table is then left out. */
    monthly: readonly OverviewMonthRow[];
    byPriority: Record<string, number>;
    byCategory: Record<string, number>;
    byStatus: Record<string, number>;
    slaConfigs: readonly SlaConfigSummaryInput[];
    slaSummary: { rows: PrioritySlaSummaryRow[]; totals: PrioritySlaSummaryRow };
    schedule: BusinessSchedule;
    workMinutesPerDay: number;
}

const COMPLIANCE_TARGET_PCT = 90;

/**
 * Sheet 1 of the summary workbook (`Executive Dashboard`), for a month, a quarter or any range:
 * KPI cards, Executive Insights, Operational Summary, a table per month when the period is longer
 * than one, Target SLA per Priority, and Compliance per Priority.
 */
export function buildMonthlyDashboardSheet(workbook: ExcelJS.Workbook, opts: MonthlyDashboardSheetOptions): void {
    const sheet = workbook.addWorksheet('Executive Dashboard');

    const { kpis, periodLabel } = opts;
    let curRow = drawCorporateExcelHeader(sheet, opts.title, periodLabel, opts.scopeLabel, 'F');

    curRow = drawExecutiveKpiCards(
        sheet,
        curRow,
        [
            { label: 'Total Tiket Masuk', value: kpis.created.toLocaleString('id-ID'), subtext: periodLabel },
            { label: 'Tiket Terselesaikan', value: kpis.resolved.toLocaleString('id-ID'), subtext: `${fmtPct(kpis.resolutionRate)} Resolution Rate · ${kpis.cancelled} Dibatalkan` },
            { label: 'Tiket Terbuka / Aktif', value: kpis.pending.toLocaleString('id-ID'), subtext: 'Dalam Antrean / Proses' },
        ],
        [['A', 'B'], ['C', 'D'], ['E', 'F']],
    );

    const insights = generateExecutiveInsights({
        periodLabel,
        totalTickets: kpis.created,
        resolvedTickets: kpis.resolved,
        openTickets: kpis.pending,
        resolutionRate: kpis.resolutionRate,
        slaComplianceRate: opts.slaSummary.totals.complianceRate,
        avgResolutionText: kpis.avgResolutionMinutes ? fmtWorkDuration(kpis.avgResolutionMinutes) : undefined,
        byPriority: opts.byPriority,
        byCategory: opts.byCategory,
        byStatus: opts.byStatus,
    });
    curRow = drawExecutiveInsightsSection(sheet, curRow, insights, 'F');

    curRow = drawSummaryMatrix(sheet, curRow, opts);
    curRow++;
    if (opts.monthly.length > 0) curRow = drawMonthTable(sheet, curRow, opts.monthly, kpis) + 1;
    curRow = drawSlaTargetTable(sheet, curRow, opts.slaConfigs, opts.workMinutesPerDay);
    curRow++;
    drawSlaComplianceTable(sheet, curRow, opts.slaSummary);

    // Column A fits "Tingkat Penyelesaian (Resolution Rate)", column B a quarter label.
    sheet.columns = [
        { width: 38 },
        { width: 24 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
    ];
}

const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}.${String(minutes % 60).padStart(2, '0')}`;

/** "Senin-Jumat, 08.00-17.00", from the configured business hours. */
function workHoursText(schedule: BusinessSchedule): string {
    const days = [...schedule.workDays].sort((a, b) => a - b);
    const consecutive = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
    const dayText = consecutive && days.length > 1
        ? `${WEEKDAYS[days[0]]}-${WEEKDAYS[days[days.length - 1]]}`
        : days.map((d) => WEEKDAYS[d]).join(', ');
    return `${dayText}, ${clock(schedule.startTime)}-${clock(schedule.endTime)}`;
}

function drawSummaryMatrix(sheet: ExcelJS.Worksheet, startRow: number, opts: MonthlyDashboardSheetOptions): number {
    let curRow = startRow;
    sheet.mergeCells(`A${curRow}:F${curRow}`);
    const matrixHeader = sheet.getCell(`A${curRow}`);
    matrixHeader.value = 'RINGKASAN METRIK OPERASIONAL';
    Object.assign(matrixHeader, { style: EXCEL_STYLES.sectionHeader });
    sheet.getRow(curRow).height = 22;
    curRow++;

    const summaryRows: Array<[string, string | number, string]> = [
        ['Periode Laporan', opts.periodLabel, `${fmtPeriod({ startDate: opts.startDate, endDate: opts.endDate })} · ${REPORT_COHORT}`],
        ['Dibatalkan', opts.kpis.cancelled, 'Tidak masuk denominator penyelesaian & dikecualikan dari penilaian SLA'],
        ['Tiket tidak dibatalkan', opts.kpis.eligible, 'Total dikurangi pembatalan'],
        ['Total Tiket Terdaftar', opts.kpis.created, 'Jumlah seluruh tiket yang masuk pada periode ini'],
        ['Tiket Berhasil Diselesaikan', opts.kpis.resolved, 'Tiket berstatus RESOLVED / CLOSED'],
        ['Tiket Masih Aktif / Terbuka', opts.kpis.pending, 'Tiket berstatus TODO, IN_PROGRESS, atau WAITING_VENDOR'],
        ['Tingkat Penyelesaian (Resolution Rate)', fmtPct(opts.kpis.resolutionRate), 'Persentase tiket terselesaikan dibanding tiket yang tidak dibatalkan'],
        ['Rata-rata Durasi Resolusi', fmtWorkDuration(opts.kpis.avgResolutionMinutes), `Rata-rata jam kerja dari tiket dibuat hingga selesai (${workHoursText(opts.schedule)})`],
    ];

    sheet.getRow(curRow).values = ['Parameter Metrik', 'Nilai Realisasi', 'Keterangan'];
    sheet.getRow(curRow).height = 22;
    ['A', 'B', 'C'].forEach((c) => Object.assign(sheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.header }));
    sheet.mergeCells(`C${curRow}:F${curRow}`);
    curRow++;

    summaryRows.forEach((r, idx) => {
        const rNum = curRow;
        sheet.getCell(`A${rNum}`).value = r[0];
        sheet.getCell(`B${rNum}`).value = r[1];
        sheet.getCell(`C${rNum}`).value = r[2];
        applyCellStyle(sheet.getCell(`A${rNum}`), EXCEL_STYLES.metricLabel);
        applyCellStyle(sheet.getCell(`B${rNum}`), EXCEL_STYLES.cellCenter);
        applyCellStyle(sheet.getCell(`C${rNum}`), EXCEL_STYLES.cell);
        sheet.mergeCells(`C${rNum}:F${rNum}`);
        sheet.getRow(rNum).height = 20;
        if (idx % 2 === 0) {
            for (const c of ['A', 'B', 'C', 'D', 'E', 'F']) {
                sheet.getCell(`${c}${rNum}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
            }
        }
        curRow++;
    });

    return curRow;
}

const MONTH_TABLE_HEADERS = ['Bulan', 'Tiket Masuk', 'Dibatalkan', 'Terselesaikan', 'Masih Aktif', 'Tingkat Penyelesaian'];
const COLUMN_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** One row per month and the period total; returns the first row after the table. */
function drawMonthTable(
    sheet: ExcelJS.Worksheet,
    startRow: number,
    months: readonly OverviewMonthRow[],
    kpis: MonthlyDashboardSheetOptions['kpis'],
): number {
    let curRow = startRow;
    sheet.mergeCells(`A${curRow}:F${curRow}`);
    const titleCell = sheet.getCell(`A${curRow}`);
    titleCell.value = 'RINGKASAN PER BULAN (BERDASARKAN BULAN TIKET DIBUAT)';
    Object.assign(titleCell, { style: EXCEL_STYLES.sectionHeader });
    sheet.getRow(curRow).height = 22;
    curRow++;

    sheet.getRow(curRow).values = MONTH_TABLE_HEADERS;
    sheet.getRow(curRow).height = 22;
    COLUMN_LETTERS.forEach((c) => Object.assign(sheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.header }));
    curRow++;

    const total = { label: 'Total', total: kpis.created, cancelled: kpis.cancelled, resolved: kpis.resolved, pending: kpis.pending, resolutionRate: kpis.resolutionRate };
    [...months, total].forEach((row, idx) => {
        const isTotal = idx === months.length;
        sheet.getRow(curRow).values = [row.label, row.total, row.cancelled, row.resolved, row.pending, fmtPct(row.resolutionRate)];
        COLUMN_LETTERS.forEach((c) => {
            const cell = sheet.getCell(`${c}${curRow}`);
            applyCellStyle(cell, c === 'A' ? (isTotal ? EXCEL_STYLES.metricLabel : EXCEL_STYLES.cell) : EXCEL_STYLES.cellCenter);
            if (isTotal) cell.font = { ...cell.font, bold: true };
            if (isTotal || idx % 2 === 0) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isTotal ? EXCEL_COLORS.primaryLight : EXCEL_COLORS.altRow } };
            }
        });
        sheet.getRow(curRow).height = 20;
        curRow++;
    });

    return curRow;
}

function drawSlaTargetTable(
    sheet: ExcelJS.Worksheet,
    startRow: number,
    configs: readonly SlaConfigSummaryInput[],
    workMinutesPerDay: number,
): number {
    let curRow = startRow;
    sheet.mergeCells(`A${curRow}:F${curRow}`);
    const titleCell = sheet.getCell(`A${curRow}`);
    titleCell.value = 'TARGET SLA PER PRIORITAS (SUMBER: KONFIGURASI SLA AKTIF)';
    Object.assign(titleCell, { style: EXCEL_STYLES.sectionHeader });
    sheet.getRow(curRow).height = 22;
    curRow++;

    sheet.getRow(curRow).values = ['Prioritas', 'Target Respon', 'Target Resolusi', 'Perhitungan Waktu'];
    sheet.getRow(curRow).height = 22;
    ['A', 'B', 'C', 'D'].forEach((c) => Object.assign(sheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.header }));
    sheet.mergeCells(`D${curRow}:F${curRow}`);
    curRow++;

    const byKey = new Map(configs.map((c) => [c.priority, c]));
    PRIORITY_REPORT_ORDER.forEach((priority, idx) => {
        const cfg = byKey.get(priority);
        sheet.getCell(`A${curRow}`).value = priorityReportLabel(priority);
        sheet.getCell(`B${curRow}`).value = cfg ? fmtSlaTargetDuration(cfg.responseTimeMinutes, workMinutesPerDay) : '—';
        sheet.getCell(`C${curRow}`).value = cfg ? fmtSlaTargetDuration(cfg.resolutionTimeMinutes, workMinutesPerDay) : '—';
        sheet.getCell(`D${curRow}`).value = cfg
            ? (cfg.businessHoursOnly !== false ? `Jam Kerja (1 HK = ${Math.round(workMinutesPerDay / 60)} jam)` : '24/7 Kalender')
            : 'Belum dikonfigurasi';

        applyCellStyle(sheet.getCell(`A${curRow}`), EXCEL_STYLES.metricLabel);
        applyCellStyle(sheet.getCell(`B${curRow}`), EXCEL_STYLES.cellCenter);
        applyCellStyle(sheet.getCell(`C${curRow}`), EXCEL_STYLES.cellCenter);
        applyCellStyle(sheet.getCell(`D${curRow}`), EXCEL_STYLES.cell);
        sheet.mergeCells(`D${curRow}:F${curRow}`);
        sheet.getRow(curRow).height = 20;
        if (idx % 2 === 0) {
            for (const c of ['A', 'B', 'C', 'D', 'E', 'F']) {
                sheet.getCell(`${c}${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
            }
        }
        curRow++;
    });

    return curRow;
}

function drawSlaComplianceTable(
    sheet: ExcelJS.Worksheet,
    startRow: number,
    summary: { rows: PrioritySlaSummaryRow[]; totals: PrioritySlaSummaryRow },
): number {
    let curRow = startRow;
    sheet.mergeCells(`A${curRow}:F${curRow}`);
    const titleCell = sheet.getCell(`A${curRow}`);
    titleCell.value = 'KEPATUHAN SLA PER PRIORITAS (TIKET HARDWARE/E-FORM & BATAL DIKECUALIKAN)';
    Object.assign(titleCell, { style: EXCEL_STYLES.sectionHeader });
    sheet.getRow(curRow).height = 22;
    curRow++;

    sheet.getRow(curRow).values = ['Prioritas', 'Dinilai', 'Memenuhi SLA', 'Melewati SLA', 'Kepatuhan SLA', 'Respon Awal Tepat'];
    sheet.getRow(curRow).height = 22;
    ['A', 'B', 'C', 'D', 'E', 'F'].forEach((c) => Object.assign(sheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.header }));
    curRow++;

    const allRows = [...summary.rows, summary.totals];
    allRows.forEach((row, idx) => {
        const isTotal = row.priority === 'TOTAL';
        sheet.getCell(`A${curRow}`).value = row.label;
        sheet.getCell(`B${curRow}`).value = row.evaluated;
        sheet.getCell(`C${curRow}`).value = row.met;
        sheet.getCell(`D${curRow}`).value = row.breached;
        sheet.getCell(`E${curRow}`).value = fmtPct(row.complianceRate);
        sheet.getCell(`F${curRow}`).value = fmtPct(row.firstResponseRate);

        applyCellStyle(sheet.getCell(`A${curRow}`), isTotal ? EXCEL_STYLES.metricLabel : EXCEL_STYLES.cell);
        ['B', 'C', 'D', 'E', 'F'].forEach((c) => applyCellStyle(sheet.getCell(`${c}${curRow}`), EXCEL_STYLES.cellCenter));
        if (isTotal) {
            ['B', 'C', 'D', 'E', 'F'].forEach((c) => {
                sheet.getCell(`${c}${curRow}`).font = { ...EXCEL_STYLES.cell.font!, bold: true, color: { argb: EXCEL_COLORS.text } };
                sheet.getCell(`${c}${curRow}`).border = allThinBorders;
            });
            sheet.getCell(`A${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.primaryLight } };
            ['B', 'C', 'D', 'E', 'F'].forEach((c) => {
                sheet.getCell(`${c}${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.primaryLight } };
            });
        } else if (idx % 2 === 0) {
            ['A', 'B', 'C', 'D', 'E', 'F'].forEach((c) => {
                sheet.getCell(`${c}${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
            });
        }

        if (row.complianceRate != null) {
            sheet.getCell(`E${curRow}`).font = {
                ...EXCEL_STYLES.cell.font!,
                bold: true,
                color: { argb: row.complianceRate >= COMPLIANCE_TARGET_PCT ? EXCEL_COLORS.positive : EXCEL_COLORS.critical },
            };
        }

        sheet.getRow(curRow).height = 20;
        curRow++;
    });

    return curRow;
}

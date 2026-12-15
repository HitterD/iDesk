import * as ExcelJS from 'exceljs';
import {
    EXCEL_COLORS,
    EXCEL_STYLES,
    allThinBorders,
    drawCorporateExcelHeader,
    drawExecutiveInsightsSection,
    drawExecutiveKpiCards,
} from '../utils/excel-styles.util';
import { fmtHours, fmtPeriod, fmtPct, REPORT_COHORT } from '../generators/report-pdf-canvas';
import { generateExecutiveInsights } from '../utils/executive-insights.util';
import {
    PRIORITY_REPORT_ORDER,
    type PrioritySlaSummaryRow,
    type SlaConfigSummaryInput,
    fmtSlaTargetDuration,
    priorityReportLabel,
} from '../utils/sla-report.util';

export interface MonthlyDashboardSheetOptions {
    monthName: string;
    year: number;
    startDate: Date;
    endDate: Date;
    scopeLabel: string;
    total: number;
    resolved: number;
    cancelled: number;
    eligible: number;
    open: number;
    resRate: number | null;
    avgHours: number | null;
    byPriority: Record<string, number>;
    byCategory: Record<string, number>;
    byStatus: Record<string, number>;
    slaConfigs: readonly SlaConfigSummaryInput[];
    slaSummary: { rows: PrioritySlaSummaryRow[]; totals: PrioritySlaSummaryRow };
    workMinutesPerDay: number;
}

const COMPLIANCE_TARGET_PCT = 90;

/**
 * Sheet 1 of the Monthly Excel export (`Executive Dashboard`), per Panel 5 mockup:
 * KPI cards, Executive Insights, Operational Summary, Target SLA per Priority, and Compliance per Priority.
 */
export function buildMonthlyDashboardSheet(workbook: ExcelJS.Workbook, opts: MonthlyDashboardSheetOptions): void {
    const sheet = workbook.addWorksheet('Executive Dashboard');

    let curRow = drawCorporateExcelHeader(
        sheet,
        `LAPORAN EKSEKUTIF BULANAN (MONTHLY REPORT) — ${opts.monthName.toUpperCase()} ${opts.year}`,
        `${opts.monthName} ${opts.year}`,
        opts.scopeLabel,
        'F',
    );

    curRow = drawExecutiveKpiCards(
        sheet,
        curRow,
        [
            { label: 'Total Tiket Masuk', value: opts.total.toLocaleString('id-ID'), subtext: `${opts.monthName} ${opts.year}` },
            { label: 'Tiket Terselesaikan', value: opts.resolved.toLocaleString('id-ID'), subtext: `${fmtPct(opts.resRate)} Resolution Rate · ${opts.cancelled} Dibatalkan` },
            { label: 'Tiket Terbuka / Aktif', value: opts.open.toLocaleString('id-ID'), subtext: 'Dalam Antrean / Proses' },
        ],
        [['A', 'B'], ['C', 'D'], ['E', 'F']],
    );

    const insights = generateExecutiveInsights({
        periodLabel: `${opts.monthName} ${opts.year}`,
        totalTickets: opts.total,
        resolvedTickets: opts.resolved,
        openTickets: opts.open,
        resolutionRate: opts.resRate,
        slaComplianceRate: opts.slaSummary.totals.complianceRate,
        avgResolutionTimeHours: opts.avgHours,
        byPriority: opts.byPriority,
        byCategory: opts.byCategory,
        byStatus: opts.byStatus,
    });
    curRow = drawExecutiveInsightsSection(sheet, curRow, insights, 'F');

    curRow = drawSummaryMatrix(sheet, curRow, opts);
    curRow++;
    curRow = drawSlaTargetTable(sheet, curRow, opts.slaConfigs, opts.workMinutesPerDay);
    curRow++;
    drawSlaComplianceTable(sheet, curRow, opts.slaSummary);

    sheet.columns = [
        { width: 28 },
        { width: 18 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
    ];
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
        ['Periode Laporan', `${opts.monthName} ${opts.year}`, `${fmtPeriod({ startDate: opts.startDate, endDate: opts.endDate })} · ${REPORT_COHORT}`],
        ['Dibatalkan', opts.cancelled, 'Tidak masuk denominator penyelesaian & dikecualikan dari penilaian SLA'],
        ['Tiket tidak dibatalkan', opts.eligible, 'Total dikurangi pembatalan'],
        ['Total Tiket Terdaftar', opts.total, 'Jumlah seluruh tiket yang masuk pada periode ini'],
        ['Tiket Berhasil Diselesaikan', opts.resolved, 'Tiket berstatus RESOLVED / CLOSED'],
        ['Tiket Masih Aktif / Terbuka', opts.open, 'Tiket berstatus TODO, IN_PROGRESS, atau WAITING_VENDOR'],
        ['Tingkat Penyelesaian (Resolution Rate)', fmtPct(opts.resRate), 'Persentase tiket terselesaikan dibanding tiket yang tidak dibatalkan'],
        ['Rata-rata Durasi Resolusi', fmtHours(opts.avgHours), 'Rata-rata waktu dari tiket dibuat hingga selesai'],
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
        Object.assign(sheet.getCell(`A${rNum}`), { style: EXCEL_STYLES.metricLabel });
        Object.assign(sheet.getCell(`B${rNum}`), { style: EXCEL_STYLES.cellCenter });
        Object.assign(sheet.getCell(`C${rNum}`), { style: EXCEL_STYLES.cell });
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

        Object.assign(sheet.getCell(`A${curRow}`), { style: EXCEL_STYLES.metricLabel });
        Object.assign(sheet.getCell(`B${curRow}`), { style: EXCEL_STYLES.cellCenter });
        Object.assign(sheet.getCell(`C${curRow}`), { style: EXCEL_STYLES.cellCenter });
        Object.assign(sheet.getCell(`D${curRow}`), { style: EXCEL_STYLES.cell });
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

        Object.assign(sheet.getCell(`A${curRow}`), { style: isTotal ? EXCEL_STYLES.metricLabel : EXCEL_STYLES.cell });
        ['B', 'C', 'D', 'E', 'F'].forEach((c) => Object.assign(sheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.cellCenter }));
        if (isTotal) {
            ['B', 'C', 'D', 'E', 'F'].forEach((c) => {
                sheet.getCell(`${c}${curRow}`).font = { ...EXCEL_STYLES.cell.font!, bold: true };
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

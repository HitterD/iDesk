import * as ExcelJS from 'exceljs';
import { createStyledWorkbook, EXCEL_COLORS, EXCEL_STYLES } from '../utils/excel-styles.util';
import { priorityReportLabel } from '../utils/sla-report.util';
import { REPORT_COHORT } from '../generators/report-pdf-canvas';
import { overviewStatusLabel } from './report-overview.format';
import type { OverviewBreakdownRow, OverviewKpis, OverviewTicketDetail, OverviewTicketRef, ReportOverview } from './report-overview.types';

/**
 * One workbook for every export from the Reports page. Numbers are stored as numbers (rates as
 * fractions with a % format, durations as hours), so the reader can sort, filter and sum them.
 */
const FMT = {
    int: '#,##0',
    pct: '0.0%',
    hours: '#,##0.0',
    points: '+0.0" poin";-0.0" poin";0" poin"',
    signedInt: '+#,##0;-#,##0;0',
    signedHours: '+#,##0.0;-#,##0.0;0',
    date: 'd mmm yyyy',
    dateTime: 'd mmm yyyy hh:mm',
} as const;
const WIB_MS = 7 * 3_600_000;
const SLA_STATE_LABEL: Record<OverviewTicketDetail['slaState'], string> = {
    met: 'Memenuhi', breached: 'Melewati', running: 'Berjalan', excluded: 'Tidak dinilai',
};
const pct = (rate: number | null) => rate == null ? null : rate / 100;
const hours = (minutes: number | null | undefined) => minutes == null ? null : Math.round(minutes / 6) / 10;
/** exceljs writes a Date as UTC; shifting by 7 hours makes Excel show WIB wall-clock time. */
const wib = (iso: string | null) => iso ? new Date(new Date(iso).getTime() + WIB_MS) : null;

interface Col { header: string; width: number; fmt?: string; align?: 'left' | 'right' | 'center' }

function setupSheet(wb: ExcelJS.Workbook, name: string, o: ReportOverview, title: string, cols: number): ExcelJS.Worksheet {
    const sheet = wb.addWorksheet(name, {
        properties: { defaultRowHeight: 18 },
        pageSetup: {
            paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
            margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
        },
        headerFooter: { oddFooter: `&L${title}&RHalaman &P dari &N` },
    });
    const last = sheet.getColumn(cols).letter;
    const generated = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(o.generatedAt));
    const lines: [string, Partial<ExcelJS.Style>, number][] = [
        ['PT SANTOS JAYA ABADI — iDesk', EXCEL_STYLES.orgHeader, 18],
        [title, EXCEL_STYLES.title, 26],
        [`Periode: ${o.period.label}   |   Cakupan: ${o.scopeLabel}   |   Diambil: ${generated} WIB`, EXCEL_STYLES.subtitle, 16],
        [REPORT_COHORT, EXCEL_STYLES.subtitle, 16],
    ];
    lines.forEach(([text, style, height], i) => {
        sheet.mergeCells(`A${i + 1}:${last}${i + 1}`);
        const cell = sheet.getCell(`A${i + 1}`);
        cell.value = text;
        cell.style = { ...style };
        sheet.getRow(i + 1).height = height;
    });
    return sheet;
}

/** Writes a header row and data rows starting at `startRow`; returns the next free row. */
function writeTable(sheet: ExcelJS.Worksheet, startRow: number, cols: Col[], rows: (ExcelJS.CellValue)[][], options: { totalRow?: ExcelJS.CellValue[]; filter?: boolean; freeze?: boolean } = {}): number {
    cols.forEach((c, i) => {
        const column = sheet.getColumn(i + 1);
        column.width = Math.max(column.width ?? 0, c.width);
    });
    const head = sheet.getRow(startRow);
    cols.forEach((c, i) => { head.getCell(i + 1).value = c.header; });
    // Tall enough for the longest header to wrap inside its column (about 1.1 characters per width unit).
    const headerLines = Math.max(...cols.map((c) => Math.ceil(c.header.length / Math.max(4, c.width * 1.05))));
    head.height = Math.max(30, headerLines * 13 + 8);
    head.eachCell((cell) => { cell.style = { ...EXCEL_STYLES.header }; });

    const styleRow = (row: ExcelJS.Row, index: number, bold = false) => {
        cols.forEach((c, i) => {
            const cell = row.getCell(i + 1);
            const numeric = typeof cell.value === 'number' || cell.value instanceof Date;
            cell.style = { ...(numeric || c.align === 'right' ? EXCEL_STYLES.cellNumber : c.align === 'center' ? EXCEL_STYLES.cellCenter : EXCEL_STYLES.cell) };
            if (c.fmt) cell.numFmt = c.fmt;
            if (bold) cell.font = { ...(cell.font ?? {}), bold: true };
            if (index % 2 === 1 || bold) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bold ? 'FFE8EDF7' : EXCEL_COLORS.altRow } };
            }
        });
    };
    rows.forEach((values, i) => {
        const row = sheet.getRow(startRow + 1 + i);
        values.forEach((v, ci) => { row.getCell(ci + 1).value = v ?? null; });
        styleRow(row, i);
    });
    let next = startRow + 1 + rows.length;
    if (rows.length === 0) {
        const row = sheet.getRow(next);
        row.getCell(1).value = 'Tidak ada data pada periode ini.';
        row.getCell(1).style = { ...EXCEL_STYLES.subtitle };
        next++;
    }
    if (options.filter && rows.length > 0) {
        sheet.autoFilter = { from: { row: startRow, column: 1 }, to: { row: startRow + rows.length, column: cols.length } };
    }
    if (options.totalRow) {
        const row = sheet.getRow(next);
        options.totalRow.forEach((v, ci) => { row.getCell(ci + 1).value = v ?? null; });
        styleRow(row, 0, true);
        next++;
    }
    if (options.freeze) {
        sheet.views = [{ state: 'frozen', xSplit: 1, ySplit: startRow, topLeftCell: `B${startRow + 1}` }];
        sheet.pageSetup.printTitlesRow = `${startRow}:${startRow}`;
    }
    return next + 1;
}

function sectionTitle(sheet: ExcelJS.Worksheet, row: number, text: string, cols: number): number {
    sheet.mergeCells(row, 1, row, cols);
    const cell = sheet.getCell(row, 1);
    cell.value = text;
    cell.style = { ...EXCEL_STYLES.sectionHeader };
    sheet.getRow(row).height = 22;
    return row + 1;
}

function kpiRows(k: OverviewKpis, p: OverviewKpis): ExcelJS.CellValue[][] {
    const n = (label: string, a: number, b: number) => [label, a, b, a - b];
    const r = (label: string, a: number | null, b: number | null) => [label, pct(a), pct(b), a == null || b == null ? null : Math.round((a - b) * 10) / 10];
    const h = (label: string, a: number | null, b: number | null) => [label, hours(a), hours(b), a == null || b == null ? null : hours(a - b)];
    return [
        n('Tiket masuk', k.created, p.created),
        n('Dibatalkan', k.cancelled, p.cancelled),
        n('Selesai', k.resolved, p.resolved),
        r('Penyelesaian (%)', k.resolutionRate, p.resolutionRate),
        n('Masih berjalan', k.pending, p.pending),
        n('Menunggu vendor', k.waitingVendor, p.waitingVendor),
        n('Dinilai SLA', k.slaEvaluated, p.slaEvaluated),
        n('Memenuhi SLA', k.slaMet, p.slaMet),
        n('Melewati SLA', k.slaBreached, p.slaBreached),
        r('Kepatuhan SLA (%)', k.slaRate, p.slaRate),
        r('Respon awal tepat waktu (%)', k.firstResponseRate, p.firstResponseRate),
        h('Rata-rata respon awal (jam kerja)', k.avgResponseMinutes, p.avgResponseMinutes),
        h('Rata-rata penyelesaian (jam kerja)', k.avgResolutionMinutes, p.avgResolutionMinutes),
        ['Rata-rata tiket per hari', k.avgPerDay, p.avgPerDay, Math.round((k.avgPerDay - p.avgPerDay) * 10) / 10],
    ];
}

function buildSummary(wb: ExcelJS.Workbook, o: ReportOverview): void {
    const cols = 6;
    const sheet = setupSheet(wb, 'Ringkasan', o, 'Laporan Layanan TI — Ringkasan', cols);
    let row = 6;
    row = sectionTitle(sheet, row, `Angka utama, dibandingkan dengan ${o.previousPeriod.label}`, cols);
    const kpiStart = row;
    row = writeTable(sheet, row, [
        { header: 'Indikator', width: 36 },
        { header: o.period.label, width: 18 },
        { header: o.previousPeriod.label, width: 18 },
        { header: 'Selisih', width: 14 },
    ], kpiRows(o.kpis, o.previous));
    // Each KPI row has its own unit, so formats go per row rather than per column.
    kpiRows(o.kpis, o.previous).forEach((values, i) => {
        const label = String(values[0]);
        const r = sheet.getRow(kpiStart + 1 + i);
        const isRate = label.includes('(%)');
        const isHours = label.includes('jam kerja');
        const isDec = label.startsWith('Rata-rata tiket');
        [2, 3].forEach((c) => { r.getCell(c).numFmt = isRate ? FMT.pct : isHours || isDec ? FMT.hours : FMT.int; });
        r.getCell(4).numFmt = isRate ? FMT.points : isHours || isDec ? FMT.signedHours : FMT.signedInt;
    });

    row = sectionTitle(sheet, row, 'Poin utama', cols);
    o.highlights.forEach((text) => {
        sheet.mergeCells(row, 1, row, cols);
        const cell = sheet.getCell(row, 1);
        cell.value = text;
        cell.style = { ...EXCEL_STYLES.insightItem };
        sheet.getRow(row).height = 30;
        row++;
    });
    row++;

    row = sectionTitle(sheet, row, 'Kepatuhan SLA per prioritas (durasi dalam jam kerja)', cols);
    row = writeTable(sheet, row, [
        { header: 'Prioritas', width: 36 },
        { header: 'Tiket', width: 18, fmt: FMT.int },
        { header: 'Dinilai SLA', width: 18, fmt: FMT.int },
        { header: 'Melewati SLA', width: 14, fmt: FMT.int },
        { header: 'Kepatuhan SLA', width: 16, fmt: FMT.pct },
        { header: 'Rata-rata penyelesaian (jam kerja)', width: 18, fmt: FMT.hours },
    ], o.slaByPriority.map((p) => [p.label, p.total, p.evaluated, p.breached, pct(p.rate), hours(p.avgResolutionMinutes)]), {
        totalRow: ['Total', o.kpis.created - o.kpis.cancelled, o.kpis.slaEvaluated, o.kpis.slaBreached, pct(o.kpis.slaRate), hours(o.kpis.avgResolutionMinutes)],
    });

    const breakdowns: [string, OverviewBreakdownRow[]][] = [
        ['Status saat ini', o.byStatus],
        ['Per kategori', o.byCategory],
        ['Per departemen pemohon', o.byDepartment],
        ['Per tim', o.byTeam],
        ['Per site', o.bySite],
    ];
    for (const [title, list] of breakdowns) {
        if (list.length === 0) continue;
        row = sectionTitle(sheet, row, title, cols);
        const total = list.reduce((s, r) => s + r.total, 0);
        row = writeTable(sheet, row, [
            { header: title.replace(/^Per /, '').replace(/^./, (c) => c.toUpperCase()), width: 36 },
            { header: 'Tiket', width: 18, fmt: FMT.int },
            { header: 'Selesai', width: 18, fmt: FMT.int },
            { header: 'Masih berjalan', width: 14, fmt: FMT.int },
            { header: 'Melewati SLA', width: 16, fmt: FMT.int },
            { header: 'Bagian dari total', width: 18, fmt: FMT.pct },
        ], list.map((r) => [r.label, r.total, r.resolved, r.pending, r.slaBreached, total ? r.total / total : null]));
    }
    sheet.views = [{ state: 'frozen', xSplit: 0, ySplit: 4, topLeftCell: 'A5' }];
}

function buildAgents(wb: ExcelJS.Workbook, o: ReportOverview): void {
    const cols: Col[] = [
        { header: 'Teknisi', width: 28 },
        { header: 'Tugas', width: 9, fmt: FMT.int },
        { header: 'Selesai', width: 9, fmt: FMT.int },
        { header: '% Selesai', width: 10, fmt: FMT.pct },
        { header: 'Masih berjalan', width: 10, fmt: FMT.int },
        { header: 'Respon awal rata-rata (jam kerja)', width: 13, fmt: FMT.hours },
        { header: 'Respon awal tepat waktu', width: 12, fmt: FMT.pct },
        { header: 'Durasi penyelesaian rata-rata (jam kerja)', width: 14, fmt: FMT.hours },
        { header: 'Dinilai SLA', width: 9, fmt: FMT.int },
        { header: 'Melewati SLA', width: 10, fmt: FMT.int },
        { header: '% SLA', width: 9, fmt: FMT.pct },
        { header: 'Rating rata-rata (1–5)', width: 10, fmt: '0.0' },
        { header: 'Jumlah rating', width: 9, fmt: FMT.int },
    ];
    const sheet = setupSheet(wb, 'Kinerja Teknisi', o, 'Laporan Layanan TI — Kinerja Teknisi', cols.length);
    const values = (a: ReportOverview['agentTotals']) => [
        a.assigned, a.resolved, pct(a.resolutionRate), a.pending, hours(a.avgResponseMinutes), pct(a.firstResponseRate),
        hours(a.avgResolutionMinutes), a.slaEvaluated, a.slaBreached, pct(a.slaRate), a.ratingAvg, a.ratingCount,
    ];
    writeTable(sheet, 6, cols, o.agents.map((a) => [a.name, ...values(a)]), {
        filter: true, freeze: true, totalRow: o.agents.length ? ['Total tim', ...values(o.agentTotals)] : undefined,
    });
}

function buildDaily(wb: ExcelJS.Workbook, o: ReportOverview): void {
    const cols: Col[] = [
        { header: 'Tanggal', width: 16, fmt: FMT.date },
        { header: 'Tiket masuk', width: 13, fmt: FMT.int },
        { header: 'Kini selesai', width: 13, fmt: FMT.int },
        { header: 'Masih berjalan', width: 14, fmt: FMT.int },
        { header: 'Dibatalkan', width: 12, fmt: FMT.int },
    ];
    const sheet = setupSheet(wb, 'Harian', o, 'Laporan Layanan TI — Tiket per Hari', cols.length);
    const sum = (key: 'created' | 'resolved' | 'pending') => o.daily.reduce((s, d) => s + d[key], 0);
    writeTable(sheet, 6, cols, o.daily.map((d) => [
        new Date(`${d.date}T00:00:00Z`), d.created, d.resolved, d.pending, d.created - d.resolved - d.pending,
    ]), {
        filter: true, freeze: true,
        totalRow: ['Total', sum('created'), sum('resolved'), sum('pending'), sum('created') - sum('resolved') - sum('pending')],
    });
}

function buildTickets(wb: ExcelJS.Workbook, o: ReportOverview): void {
    const cols: Col[] = [
        { header: 'No. tiket', width: 16 },
        { header: 'Judul', width: 40 },
        { header: 'Dibuat', width: 17, fmt: FMT.dateTime },
        { header: 'Status', width: 14 },
        { header: 'Prioritas', width: 10 },
        { header: 'Kategori', width: 16 },
        { header: 'Tim', width: 14 },
        { header: 'Site', width: 9 },
        { header: 'Pemohon', width: 22 },
        { header: 'Departemen', width: 18 },
        { header: 'Teknisi', width: 22 },
        { header: 'Respon awal (jam kerja)', width: 11, fmt: FMT.hours },
        { header: 'Selesai pada', width: 17, fmt: FMT.dateTime },
        { header: 'Durasi penyelesaian (jam kerja)', width: 12, fmt: FMT.hours },
        { header: 'SLA', width: 13 },
        { header: 'Lewat SLA (jam kerja)', width: 11, fmt: FMT.hours },
    ];
    const sheet = setupSheet(wb, 'Rincian Tiket', o, 'Laporan Layanan TI — Rincian Tiket', cols.length);
    const list = [...(o.tickets ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    writeTable(sheet, 6, cols, list.map((t) => [
        t.ticketNumber, t.title, wib(t.createdAt), overviewStatusLabel(t.status), priorityReportLabel(t.priority), t.category, t.team, t.site,
        t.requester, t.department, t.assignee, hours(t.responseMinutes), wib(t.resolvedAt), hours(t.resolutionMinutes),
        SLA_STATE_LABEL[t.slaState], hours(t.overdueMinutes),
    ]), { filter: true, freeze: true });
    list.forEach((t, i) => {
        if (t.slaState !== 'breached') return;
        const cell = sheet.getRow(7 + i).getCell(15);
        cell.font = { ...(cell.font ?? {}), bold: true, color: { argb: EXCEL_COLORS.critical } };
    });
}

function buildBreached(wb: ExcelJS.Workbook, o: ReportOverview): void {
    const cols: Col[] = [
        { header: 'No. tiket', width: 16 },
        { header: 'Judul', width: 44 },
        { header: 'Prioritas', width: 10 },
        { header: 'Status', width: 14 },
        { header: 'Teknisi', width: 22 },
        { header: 'Pemohon', width: 22 },
        { header: 'Departemen', width: 18 },
        { header: 'Dibuat', width: 17, fmt: FMT.dateTime },
        { header: 'Lewat SLA (jam kerja)', width: 12, fmt: FMT.hours },
    ];
    const sheet = setupSheet(wb, 'Melewati SLA', o, 'Laporan Layanan TI — Tiket Melewati SLA', cols.length);
    writeTable(sheet, 6, cols, o.attention.breached.map((t: OverviewTicketRef) => [
        t.ticketNumber, t.title, priorityReportLabel(t.priority), overviewStatusLabel(t.status), t.assignee ?? 'Belum ada', t.requester, t.department,
        wib(t.createdAt), hours(t.overdueMinutes),
    ]), { filter: true, freeze: true });
}

export function buildOverviewWorkbook(o: ReportOverview): ExcelJS.Workbook {
    const wb = createStyledWorkbook();
    wb.title = `Laporan Layanan TI ${o.period.label}`;
    buildSummary(wb, o);
    buildAgents(wb, o);
    buildDaily(wb, o);
    buildTickets(wb, o);
    buildBreached(wb, o);
    return wb;
}

export function overviewWorkbookFilename(o: ReportOverview): string {
    return `laporan-layanan-ti-${o.period.startDate}_${o.period.endDate}.xlsx`;
}

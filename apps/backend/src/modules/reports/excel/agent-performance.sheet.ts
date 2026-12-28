import * as ExcelJS from 'exceljs';
import {
    EXCEL_COLORS,
    EXCEL_STYLES,
    applyAutoFilter,
    applyCellStyle,
    applyFullBorders,
    applyHeaderStyle,
    applyRowStyle,
    drawCorporateExcelHeader,
    setupFreezePanes,
} from '../utils/excel-styles.util';
import { fmtPct } from '../generators/report-pdf-canvas';
import { fmtWorkDuration } from '../overview/report-overview.format';
import type { OverviewAgentRow, OverviewAgentTotals } from '../overview/report-overview.types';

export interface AgentSheetOptions {
    title: string;
    periodLabel: string;
    scopeLabel: string;
    agents: readonly OverviewAgentRow[];
    totals: OverviewAgentTotals;
}

const HEADERS = ['Nama Teknisi', 'Tugas', 'Diselesaikan', 'Tingkat Resolusi (%)', 'Rata-rata Respon', 'Rata-rata Resolusi', 'Kepatuhan SLA (%)'];
const WIDTHS = [36, 14, 15, 22, 20, 20, 20];
const LAST_COLUMN = 'G';
const SLA_COLUMN = HEADERS.length;
const SLA_GOOD_PCT = 90;
const SLA_WARN_PCT = 70;
const EMPTY_TEXT = 'Belum ada tiket yang ditugaskan pada periode ini.';

/** Sheet 1 of the technician workbook: the same numbers as the technician PDF, with the team total. */
export function buildAgentSheet(workbook: ExcelJS.Workbook, opts: AgentSheetOptions): void {
    const sheet = workbook.addWorksheet('Kinerja Teknisi');
    const headerRow = drawCorporateExcelHeader(sheet, opts.title, opts.periodLabel, opts.scopeLabel, LAST_COLUMN);
    sheet.getRow(headerRow).values = HEADERS;
    applyHeaderStyle(sheet.getRow(headerRow));
    setupFreezePanes(sheet, headerRow);
    WIDTHS.forEach((width, i) => { sheet.getColumn(i + 1).width = width; });

    if (opts.agents.length === 0) {
        sheet.mergeCells(`A${headerRow + 1}:${LAST_COLUMN}${headerRow + 1}`);
        sheet.getCell(`A${headerRow + 1}`).value = EMPTY_TEXT;
        applyCellStyle(sheet.getCell(`A${headerRow + 1}`), EXCEL_STYLES.cell);
        return;
    }

    opts.agents.forEach((agent, idx) => writeRow(sheet, headerRow + 1 + idx, agent.name, agent, idx));
    const lastAgentRow = headerRow + opts.agents.length;
    const totalRow = lastAgentRow + 1;
    writeRow(sheet, totalRow, 'Total Tim', opts.totals, 1);
    sheet.getRow(totalRow).eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.primaryLight } };
        cell.font = { ...cell.font, bold: true };
    });

    // The filter stops above the total, so sorting never moves it into the names.
    applyAutoFilter(sheet, 'A', headerRow, LAST_COLUMN, lastAgentRow);
    applyFullBorders(sheet, headerRow, totalRow, HEADERS.length);
}

function writeRow(sheet: ExcelJS.Worksheet, rowNumber: number, name: string, a: OverviewAgentTotals, idx: number): void {
    const row = sheet.getRow(rowNumber);
    row.values = [
        name,
        a.assigned,
        a.resolved,
        fmtPct(a.resolutionRate),
        fmtWorkDuration(a.avgResponseMinutes),
        fmtWorkDuration(a.avgResolutionMinutes),
        fmtPct(a.slaRate),
    ];
    applyRowStyle(row, idx);
    for (let c = 2; c <= HEADERS.length; c++) row.getCell(c).alignment = { horizontal: 'center', vertical: 'middle' };

    // SLA not evaluated (null) stays uncoloured: no data is not a failure.
    if (a.slaRate == null) return;
    const color = a.slaRate >= SLA_GOOD_PCT ? EXCEL_COLORS.positive : a.slaRate >= SLA_WARN_PCT ? EXCEL_COLORS.caution : EXCEL_COLORS.critical;
    row.getCell(SLA_COLUMN).font = { name: 'Calibri', size: 10, bold: true, color: { argb: color } };
}

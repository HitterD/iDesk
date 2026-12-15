import * as ExcelJS from 'exceljs';
import { type BusinessSchedule } from '../../sla-config/business-hours.calc';
import {
    EXCEL_COLORS,
    EXCEL_STYLES,
    applyAutoFilter,
    applyFullBorders,
    applyHeaderStyle,
    applyRowStyle,
    autoFitColumns,
    getPriorityColor,
    getStatusColor,
    setupFreezePanes,
} from '../utils/excel-styles.util';
import {
    type CancelActorMeta,
    type TicketReportInput,
    describeTicketSlaStatus,
    fmtResolvedTimestamp,
    fmtWibTimestamp,
    formatTicketKeterangan,
    formatVendorPauseHours,
    priorityReportLabel,
} from '../utils/sla-report.util';

export interface DetailTicketSheetOptions {
    tickets: readonly TicketReportInput[];
    asOf: Date;
    schedule: BusinessSchedule;
    nonSlaIds?: ReadonlySet<string>;
    cancelActors?: ReadonlyMap<string, CancelActorMeta>;
    businessHoursByPriority?: ReadonlyMap<string, boolean>;
}

const TOTAL_COLUMNS = 14;

/**
 * Sheet 2 of the Monthly Excel export (`Detail Tiket`), laid out per approved Panel 4 mockup:
 * neutral readable rows, semantic colors only on Status / Priority / Status SLA, freeze header, autofilter.
 */
export function buildDetailTicketSheet(workbook: ExcelJS.Workbook, opts: DetailTicketSheetOptions): void {
    const sheet = workbook.addWorksheet('Detail Tiket');

    sheet.columns = [
        { header: 'No. Tiket', key: 'ticketNumber', width: 16 },
        { header: 'Judul Masalah / Permintaan', key: 'title', width: 34 },
        { header: 'Status', key: 'status', width: 15 },
        { header: 'Prioritas', key: 'priority', width: 12 },
        { header: 'Kategori', key: 'category', width: 18 },
        { header: 'Pemohon', key: 'createdBy', width: 20 },
        { header: 'Teknisi', key: 'assignedTo', width: 20 },
        { header: 'Dibuat (WIB)', key: 'createdAt', width: 24 },
        { header: 'Selesai / Resolved', key: 'resolvedAt', width: 22 },
        { header: 'Batas SLA', key: 'slaTarget', width: 24 },
        { header: 'Status SLA', key: 'slaStatus', width: 24 },
        { header: 'Jeda Vendor', key: 'vendorPause', width: 14 },
        { header: 'Keterangan', key: 'keterangan', width: 42 },
        { header: 'Update Terakhir', key: 'updatedAt', width: 24 },
    ];

    applyHeaderStyle(sheet, 1);
    setupFreezePanes(sheet, 1);

    opts.tickets.forEach((ticket, idx) => {
        const isNonSla = Boolean(opts.nonSlaIds?.has(ticket.id));
        const slaInfo = describeTicketSlaStatus(ticket, {
            asOf: opts.asOf,
            schedule: opts.schedule,
            isNonSla,
            businessHoursOnly: opts.businessHoursByPriority?.get(ticket.priority) ?? true,
        });
        const keterangan = formatTicketKeterangan(ticket, opts.cancelActors?.get(ticket.id));
        const slaTargetText = isNonSla || !ticket.slaTarget ? '—' : fmtWibTimestamp(ticket.slaTarget);

        const row = sheet.addRow({
            ticketNumber: ticket.ticketNumber || ticket.id.substring(0, 8),
            title: ticket.title || '',
            status: ticket.status,
            priority: priorityReportLabel(ticket.priority),
            category: ticket.category || 'General',
            createdBy: ticket.user?.fullName || 'Unknown',
            assignedTo: ticket.assignedTo?.fullName || 'Unassigned',
            createdAt: fmtWibTimestamp(ticket.createdAt),
            resolvedAt: fmtResolvedTimestamp(ticket.resolvedAt),
            slaTarget: slaTargetText,
            slaStatus: slaInfo.label,
            vendorPause: formatVendorPauseHours(ticket.totalWaitingVendorMinutes),
            keterangan,
            updatedAt: fmtWibTimestamp(ticket.updatedAt),
        });

        applyRowStyle(row, idx);
        row.height = Math.max(22, Math.min(54, Math.ceil(keterangan.length / 44) * 14));

        // Status pill font color only (keeps neutral row legibility)
        const statusCell = row.getCell(3);
        statusCell.font = { ...EXCEL_STYLES.cell.font!, bold: true, color: getStatusColor(ticket.status) };

        // Priority font color (bold for Blocker/Urgent)
        const priorityCell = row.getCell(4);
        const highlightPriority = ticket.priority === 'CRITICAL' || ticket.priority === 'HIGH';
        priorityCell.font = {
            ...EXCEL_STYLES.cell.font!,
            bold: highlightPriority,
            color: getPriorityColor(ticket.priority),
        };

        // Status SLA semantic color
        const slaCell = row.getCell(11);
        slaCell.font = {
            ...EXCEL_STYLES.cell.font!,
            bold: slaInfo.tone === 'met' || slaInfo.tone === 'breached',
            italic: slaInfo.tone === 'excluded',
            color: {
                argb: slaInfo.tone === 'met'
                    ? EXCEL_COLORS.positive
                    : slaInfo.tone === 'breached'
                        ? EXCEL_COLORS.critical
                        : slaInfo.tone === 'excluded'
                            ? EXCEL_COLORS.textMuted
                            : EXCEL_COLORS.text,
            },
        };

        row.getCell(2).alignment = { vertical: 'middle', wrapText: true };
        row.getCell(13).alignment = { vertical: 'middle', wrapText: true };
    });

    if (opts.tickets.length > 0) {
        applyAutoFilter(sheet, 'A', 1, 'N', opts.tickets.length + 1);
        applyFullBorders(sheet, 1, opts.tickets.length + 1, TOTAL_COLUMNS);
    }
    autoFitColumns(sheet, 12, 42);
    // Lock deliberate widths for narrative & timestamp columns so autoFit doesn't crush or bloat them
    sheet.getColumn(2).width = 34;
    sheet.getColumn(13).width = 44;
    sheet.getColumn(14).width = 24;
}

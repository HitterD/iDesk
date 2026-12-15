import { type Cell, INK, ReportCanvas, fmtInt, fmtPct, toneForRate } from '../generators/report-pdf-canvas';
import {
    type BreachedTicketHighlight,
    type CancelledTicketHighlight,
    type PrioritySlaSummaryRow,
    type SlaConfigSummaryInput,
    fmtSlaTargetDuration,
} from '../utils/sla-report.util';

export interface MonthlySlaPdfData {
    slaConfigs?: readonly SlaConfigSummaryInput[];
    slaSummary?: { rows: PrioritySlaSummaryRow[]; totals: PrioritySlaSummaryRow };
    breachedTickets?: readonly BreachedTicketHighlight[];
    cancelledDetails?: readonly CancelledTicketHighlight[];
}

const rateCell = (rate: number | null): Cell => {
    if (rate == null) return { text: '—' };
    const tone = toneForRate(rate, 90, 75);
    return { text: fmtPct(rate), bold: true, color: tone === 'good' ? INK.green : tone === 'warn' ? INK.amber : INK.red };
};

/**
 * Draws the Monthly PDF SLA breakdown & exception tables per Panel 6 mockup:
 * SLA compliance by priority (with target reference) + breached tickets + cancelled tickets with reasons.
 */
export function drawMonthlySlaPdfSections(canvas: ReportCanvas, data: MonthlySlaPdfData): void {
    if (data.slaSummary) {
        const targetMap = new Map((data.slaConfigs ?? []).map((c) => [c.priority, c]));
        canvas.section(
            'Kepatuhan SLA per prioritas',
            'Evaluasi tiket selesai dan tiket aktif yang sudah melewati batas SLA. Tiket dibatalkan serta Hardware/E-Form dikecualikan.',
        );
        const rows: Cell[][] = [...data.slaSummary.rows, data.slaSummary.totals].map((r) => {
            const isTotal = r.priority === 'TOTAL';
            const cfg = targetMap.get(r.priority);
            const targetText = isTotal ? 'Target >= 90%' : cfg ? fmtSlaTargetDuration(cfg.resolutionTimeMinutes) : '—';
            return [
                { text: r.label, bold: isTotal || r.priority === 'CRITICAL', color: r.priority === 'CRITICAL' ? INK.red : undefined },
                { text: targetText, bold: isTotal },
                { text: fmtInt(r.evaluated), bold: isTotal },
                { text: fmtInt(r.met), bold: isTotal, color: r.met > 0 ? INK.green : undefined },
                { text: fmtInt(r.breached), bold: isTotal, color: r.breached > 0 ? INK.red : undefined },
                rateCell(r.complianceRate),
                rateCell(r.firstResponseRate),
            ];
        });
        canvas.table(
            [
                { header: 'Prioritas', width: 1.1 },
                { header: 'Target SLA', width: 1.2 },
                { header: 'Dinilai', width: 0.8, align: 'right' },
                { header: 'Memenuhi', width: 0.9, align: 'right' },
                { header: 'Melewati', width: 0.9, align: 'right' },
                { header: '% SLA', width: 0.95, align: 'right' },
                { header: '% Respon', width: 1.0, align: 'right' },
            ],
            rows,
        );
    }

    if (data.breachedTickets && data.breachedTickets.length > 0) {
        canvas.section('Tiket melewati SLA', 'Daftar tiket yang melewati target penyelesaian beserta keterangannya.');
        canvas.table(
            [
                { header: 'No. tiket', width: 1.2 },
                { header: 'Prioritas', width: 0.9 },
                { header: 'Teknisi', width: 1.5 },
                { header: 'Keterlambatan', width: 1.2 },
                { header: 'Keterangan', width: 2.8 },
            ],
            data.breachedTickets.slice(0, 30).map((t) => [
                { text: t.ticketNumber, bold: true },
                { text: t.priorityLabel, bold: t.priority === 'CRITICAL', color: t.priority === 'CRITICAL' ? INK.red : undefined },
                { text: t.picName },
                { text: t.overdueLabel, bold: true, color: INK.red },
                { text: t.note },
            ]),
            'Tidak ada tiket melewati SLA.',
            'Tiket melewati SLA',
        );
    }

    if (data.cancelledDetails && data.cancelledDetails.length > 0) {
        canvas.section('Tiket dibatalkan', 'Dikecualikan dari kepatuhan SLA.');
        canvas.table(
            [
                { header: 'No. tiket', width: 1.3 },
                { header: 'Prioritas', width: 1.0 },
                { header: 'Oleh', width: 1.7 },
                { header: 'Alasan pembatalan', width: 3.6 },
            ],
            data.cancelledDetails.slice(0, 30).map((t) => [
                { text: t.ticketNumber, bold: true },
                { text: t.priorityLabel },
                { text: t.actorName },
                { text: t.reasonText },
            ]),
            'Tidak ada tiket dibatalkan.',
            'Tiket dibatalkan',
        );
    }
}

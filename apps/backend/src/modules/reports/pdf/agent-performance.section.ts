import { type AgentMetrics } from '../generators/agent-performance.report';
import { type Cell, INK, ReportCanvas, fmtInt, fmtMinutes, fmtPct, toneForRate } from '../generators/report-pdf-canvas';
import { metricRate, summarizeAgentMetrics } from '../utils/report-metrics.util';
import { PRIORITY_REPORT_ORDER } from '../utils/sla-report.util';

const rateCell = (rate: number | null | undefined): Cell => {
    if (rate == null) return { text: '—' };
    const tone = toneForRate(rate, 90, 75);
    return { text: fmtPct(rate), bold: true, color: tone === 'good' ? INK.green : tone === 'warn' ? INK.amber : INK.red };
};

/**
 * Draws the Agent Performance A4 landscape table per Panel 7 mockup:
 * includes % Respon awal + SLA compliance per priority (Low/Normal/Urgent/Blocker) + weighted Team summary row + footnote.
 */
export function drawAgentPerformanceTable(canvas: ReportCanvas, agents: readonly AgentMetrics[]): void {
    const teamFrEval = agents.reduce((s, a) => s + (a.firstResponseEvaluated ?? 0), 0);
    const teamFrComp = agents.reduce((s, a) => s + (a.firstResponseCompliant ?? 0), 0);
    const summary = summarizeAgentMetrics(agents);

    const priorityRate = (priority: string): number | null => {
        const ev = agents.reduce((s, a) => s + (a.slaByPriority?.[priority]?.evaluated ?? 0), 0);
        const co = agents.reduce((s, a) => s + (a.slaByPriority?.[priority]?.compliant ?? 0), 0);
        return metricRate(co, ev);
    };

    const rows: Cell[][] = agents.map((m) => [
        { text: m.agentName, bold: true },
        { text: fmtInt(m.totalAssigned) },
        { text: fmtInt(m.totalResolved) },
        rateCell(m.resolutionRate),
        { text: fmtMinutes(m.avgResponseTimeMinutes) },
        rateCell(m.firstResponseComplianceRate ?? null),
        { text: fmtMinutes(m.avgResolutionTimeMinutes) },
        rateCell(m.slaByPriority?.LOW?.rate ?? null),
        rateCell(m.slaByPriority?.MEDIUM?.rate ?? null),
        rateCell(m.slaByPriority?.HIGH?.rate ?? null),
        rateCell(m.slaByPriority?.CRITICAL?.rate ?? null),
        rateCell(m.slaComplianceRate),
    ]);

    if (agents.length > 0) {
        rows.push([
            { text: 'Tim (Total / Berbobot)', bold: true, color: INK.brand },
            { text: fmtInt(summary.totalAssigned), bold: true },
            { text: fmtInt(summary.totalResolved), bold: true },
            rateCell(summary.resolutionRate),
            { text: fmtMinutes(summary.avgResponseTimeMinutes), bold: true },
            rateCell(metricRate(teamFrComp, teamFrEval)),
            { text: fmtMinutes(summary.avgResolutionTimeMinutes), bold: true },
            rateCell(priorityRate('LOW')),
            rateCell(priorityRate('MEDIUM')),
            rateCell(priorityRate('HIGH')),
            rateCell(priorityRate('CRITICAL')),
            rateCell(summary.slaComplianceRate),
        ]);
    }

    canvas.section(
        'Kinerja per teknisi',
        'Urut dari tiket selesai terbanyak. Respon = rata-rata respon awal, Durasi = rata-rata waktu penyelesaian.',
    );

    canvas.table(
        [
            { header: 'Teknisi', width: 2.3 },
            { header: 'Tugas', width: 0.7, align: 'right' },
            { header: 'Selesai', width: 0.75, align: 'right' },
            { header: '% Selesai', width: 0.9, align: 'right' },
            { header: 'Respon', width: 0.85, align: 'right' },
            { header: '% Respon awal', width: 0.95, align: 'right' },
            { header: 'Durasi', width: 0.85, align: 'right' },
            { header: 'Low', width: 0.75, align: 'right' },
            { header: 'Normal', width: 0.75, align: 'right' },
            { header: 'Urgent', width: 0.75, align: 'right' },
            { header: 'Blocker', width: 0.75, align: 'right' },
            { header: '% SLA', width: 0.8, align: 'right' },
        ],
        rows,
    );

    // Keep priority order referenced for clarity in tests/audits.
    if (PRIORITY_REPORT_ORDER.length > 0) {
        canvas.note(
            'Catatan: % Respon awal = proporsi tiket yang direspon pertama sebelum batas First Response SLA; Low/Normal/Urgent/Blocker = kepatuhan SLA per prioritas; Tim = agregasi berbobot total.',
        );
    }
}

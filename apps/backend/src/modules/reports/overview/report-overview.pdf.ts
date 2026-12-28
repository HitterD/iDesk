import {
    type BarRow, type Cell, type Column, type Kpi, INK, type ReportCanvas,
    REPORT_COHORT, fmtDateShort, fmtInt, fmtPct, priorityLabel, toneForRate,
} from '../generators/report-pdf-canvas';
import { countDelta, durationDelta, fmtWorkMinutes, rateDelta, type Delta } from './report-overview.format';
import type { OverviewBreakdownRow, OverviewDay, OverviewMonthRow, OverviewTicketRef, ReportOverview } from './report-overview.types';
import { BREAKDOWN_LIMIT } from './report-overview.builder';

const STATUS_COLORS: Record<string, string> = {
    TODO: INK.sky, IN_PROGRESS: INK.brand, WAITING_VENDOR: INK.amber, RESOLVED: INK.green, CLOSED: INK.gray, CANCELLED: INK.red,
};
const PRIORITY_COLORS: Record<string, string> = { CRITICAL: INK.red, HIGH: INK.amber, MEDIUM: INK.brand, LOW: INK.gray };
const DURATION_NOTE = 'Durasi dalam jam kerja, sama seperti perhitungan SLA.';

export const rateCell = (rate: number | null, good = 90, warn = 75): Cell => {
    if (rate == null) return { text: '—', color: INK.tertiary };
    const tone = toneForRate(rate, good, warn);
    return { text: fmtPct(rate), bold: true, color: tone === 'good' ? INK.green : tone === 'warn' ? INK.amber : INK.red };
};
const countCell = (n: number, bad = false): Cell => ({ text: fmtInt(n), bold: bad && n > 0, color: bad && n > 0 ? INK.red : undefined });
const muted = (text: string): Cell => ({ text, color: INK.tertiary });

/** Header line under the title: the period, how far its data runs when it is still going, and the cohort rule. */
export function periodLine(o: ReportOverview): string {
    const until = o.periodInProgress ? ` (data sampai ${fmtDateShort(new Date(o.generatedAt))})` : '';
    return `${o.period.label}${until} · ${REPORT_COHORT}`;
}

/** A free range names both ends ("vs 4 Jul – 30 Sep"), too long for one line of a card. */
const wrapped = (delta: Delta | undefined) => delta && { ...delta, wrap: true };

/** The five KPI cards on page 1, each compared with the previous period. */
export function overviewKpis(o: ReportOverview): Kpi[] {
    const k = o.kpis;
    const p = o.previous;
    const label = o.previousPeriod.shortLabel;
    return [
        {
            label: 'Tiket masuk', value: fmtInt(k.created),
            note: `${fmtInt(k.cancelled)} dibatalkan`,
            delta: wrapped(countDelta(k.created, p.created, label)),
        },
        {
            label: 'Selesai', value: fmtInt(k.resolved),
            note: `${fmtPct(k.resolutionRate)} selesai`, tone: toneForRate(k.resolutionRate),
            delta: wrapped(rateDelta(k.resolutionRate, p.resolutionRate, label)),
        },
        {
            label: 'Masih berjalan', value: fmtInt(k.pending),
            note: k.waitingVendor > 0 ? `${fmtInt(k.waitingVendor)} tunggu vendor` : 'tanpa vendor',
            tone: k.pending > 0 ? 'warn' : 'good',
            delta: wrapped(countDelta(k.pending, p.pending, label, 'down')),
        },
        {
            label: 'Kepatuhan SLA', value: fmtPct(k.slaRate),
            note: k.slaEvaluated ? `${fmtInt(k.slaBreached)} lewat SLA` : 'belum dinilai',
            tone: k.slaBreached > 0 ? toneForRate(k.slaRate) : 'good',
            delta: wrapped(rateDelta(k.slaRate, p.slaRate, label)),
        },
        {
            label: 'Rata-rata selesai', value: fmtWorkMinutes(k.avgResolutionMinutes),
            note: `respon ${fmtWorkMinutes(k.avgResponseMinutes)}`,
            delta: wrapped(durationDelta(k.avgResolutionMinutes, p.avgResolutionMinutes, label)),
        },
    ];
}

/** Daily bars for up to 31 days; a longer range is drawn per week (each bar dated by its first day). */
export function chartDays(daily: OverviewDay[]): { date: string; created: number; resolved: number }[] {
    if (daily.length <= 31) return daily;
    const weeks: { date: string; created: number; resolved: number }[] = [];
    daily.forEach((d, i) => {
        if (i % 7 === 0) weeks.push({ date: d.date, created: 0, resolved: 0 });
        const w = weeks[weeks.length - 1];
        w.created += d.created;
        w.resolved += d.resolved;
    });
    return weeks;
}

const barRows = (rows: OverviewBreakdownRow[], colors?: Record<string, string>): BarRow[] =>
    rows.filter((r) => r.total > 0).map((r) => ({ label: r.label, value: r.total, color: colors?.[r.key] ?? (r.key === '__other__' ? INK.gray : undefined) }));

function breakdownTable(canvas: ReportCanvas, title: string, rows: OverviewBreakdownRow[]): void {
    if (rows.length === 0) return;
    canvas.section(title, undefined, 70);
    canvas.table(
        [
            { header: title.replace(/^Per /, '').replace(/^./, (c) => c.toUpperCase()), width: 3.2 },
            { header: 'Tiket', width: 1, align: 'right' },
            { header: 'Selesai', width: 1, align: 'right' },
            { header: 'Masih berjalan', width: 1.2, align: 'right' },
            { header: 'Melewati SLA', width: 1.2, align: 'right' },
        ],
        rows.map((r) => [{ text: r.label }, { text: fmtInt(r.total), bold: true }, countCell(r.resolved), countCell(r.pending), countCell(r.slaBreached, true)]),
        undefined, title,
    );
}

function ticketRows(list: OverviewTicketRef[]): Cell[][] {
    return list.map((t) => [
        { text: t.ticketNumber, bold: true },
        { text: t.title || '—' },
        { text: priorityLabel(t.priority), color: PRIORITY_COLORS[t.priority] },
        t.assignee ? { text: t.assignee } : muted('Belum ada'),
        { text: t.overdueMinutes != null ? `+${fmtWorkMinutes(t.overdueMinutes)}` : '—', bold: true, color: INK.red },
    ]);
}

const ticketColumns = (): Column[] => [
    { header: 'No. tiket', width: 1.5 },
    { header: 'Judul', width: 3.6 },
    { header: 'Prioritas', width: 1 },
    { header: 'Teknisi', width: 1.8 },
    { header: 'Lewat SLA', width: 1.2, align: 'right' as const },
];

export function agentTableColumns(): Column[] {
    return [
        { header: 'Teknisi', width: 2.6 },
        { header: 'Tugas', width: 0.9, align: 'right' },
        { header: 'Selesai', width: 0.9, align: 'right' },
        { header: '% Selesai', width: 1, align: 'right' },
        { header: 'Masih berjalan', width: 1, align: 'right' },
        { header: 'Respon awal', width: 1.1, align: 'right' },
        { header: 'Durasi selesai', width: 1.1, align: 'right' },
        { header: '% SLA', width: 1, align: 'right' },
        { header: 'Melewati SLA', width: 1, align: 'right' },
        { header: 'Rating (jumlah)', width: 1, align: 'right' },
    ];
}

export function agentTableRows(o: ReportOverview): Cell[][] {
    const rating = (avg: number | null, count: number): Cell => avg == null ? muted('—') : { text: `${avg.toLocaleString('id-ID')} (${count})` };
    const row = (name: string, a: ReportOverview['agentTotals'], bold = false): Cell[] => [
        { text: name, bold },
        { text: fmtInt(a.assigned), bold },
        { text: fmtInt(a.resolved), bold },
        rateCell(a.resolutionRate),
        countCell(a.pending),
        { text: fmtWorkMinutes(a.avgResponseMinutes) },
        { text: fmtWorkMinutes(a.avgResolutionMinutes) },
        rateCell(a.slaRate),
        countCell(a.slaBreached, true),
        rating(a.ratingAvg, a.ratingCount),
    ];
    return [
        ...o.agents.map((a) => row(a.name, a)),
        ...(o.agents.length > 1 ? [row('Total tim', o.agentTotals, true)] : []),
    ];
}

/**
 * One row per month and the period total, kept on one page. `withCancelled` adds the cancelled column
 * (the summary report); the technician report counts no cancelled tickets and calls the first count "Tugas".
 */
function monthTable(canvas: ReportCanvas, months: OverviewMonthRow[], total: Omit<OverviewMonthRow, 'month' | 'label'>, withCancelled: boolean): void {
    const columns: Column[] = [
        { header: 'Bulan', width: 2.6 },
        { header: withCancelled ? 'Tiket masuk' : 'Tugas', width: 1, align: 'right' },
        ...(withCancelled ? [{ header: 'Dibatalkan', width: 1, align: 'right' as const }] : []),
        { header: 'Selesai', width: 1, align: 'right' },
        { header: 'Masih berjalan', width: 1, align: 'right' },
        { header: '% Selesai', width: 1, align: 'right' },
    ];
    const rows = [...months, { ...total, month: '', label: 'Total' }].map((m, i): Cell[] => {
        const bold = i === months.length;
        return [
            { text: m.label, bold },
            { text: fmtInt(m.total), bold },
            ...(withCancelled ? [{ text: fmtInt(m.cancelled), bold }] : []),
            { text: fmtInt(m.resolved), bold },
            { text: fmtInt(m.pending), bold },
            rateCell(m.resolutionRate),
        ];
    });
    canvas.section('Per bulan', 'Berdasarkan bulan tiket dibuat, dengan status saat laporan diambil.', canvas.tableHeight(columns, rows));
    canvas.table(columns, rows);
}

/** Report for management: one page of headlines, then the detail behind them. */
export function drawOverviewSummary(canvas: ReportCanvas, o: ReportOverview): void {
    canvas.kpis(overviewKpis(o));
    canvas.highlights(o.highlights);
    const k = o.kpis;
    if (o.monthly.length > 0) {
        monthTable(canvas, o.monthly, { total: k.created, cancelled: k.cancelled, resolved: k.resolved, pending: k.pending, resolutionRate: k.resolutionRate }, true);
    }

    const until = o.periodInProgress && o.daily.length ? ` Sampai ${fmtDateShort(new Date(`${o.daily[o.daily.length - 1].date}T12:00:00+07:00`))}.` : '';
    canvas.section(o.daily.length > 31 ? 'Tren mingguan' : 'Tren harian',
        `${o.daily.length > 31 ? 'Tiket dibuat per minggu' : 'Tiket dibuat per hari'}, dan berapa dari tiket itu yang kini selesai.${until}`, 140);
    canvas.dailyChart(chartDays(o.daily));

    canvas.section('Komposisi tiket', undefined, 120);
    canvas.barGroups([
        { title: 'Status saat ini', rows: barRows(o.byStatus, STATUS_COLORS) },
        { title: 'Prioritas', rows: barRows(o.byPriority, PRIORITY_COLORS) },
    ]);

    // The detail starts on a new page, unless the month table already pushed the breakdown onto it.
    if (o.monthly.length === 0 || canvas.pageCount === 1) canvas.pageBreak();
    canvas.section('Kepatuhan SLA per prioritas', 'Durasi dalam jam kerja. Tiket dibatalkan dan tiket tanpa SLA tidak dinilai.', 90);
    const slaRows: Cell[][] = o.slaByPriority.map((p) => [
        { text: p.label, bold: true, color: PRIORITY_COLORS[p.priority] },
        { text: fmtInt(p.total) },
        { text: fmtInt(p.evaluated) },
        { text: fmtInt(p.met) },
        countCell(p.breached, true),
        rateCell(p.rate),
        rateCell(p.firstResponseRate),
        { text: fmtWorkMinutes(p.avgResolutionMinutes) },
    ]);
    slaRows.push([
        { text: 'Total', bold: true }, { text: fmtInt(k.created - k.cancelled), bold: true }, { text: fmtInt(k.slaEvaluated), bold: true },
        { text: fmtInt(k.slaMet), bold: true }, countCell(k.slaBreached, true), rateCell(k.slaRate), rateCell(k.firstResponseRate),
        { text: fmtWorkMinutes(k.avgResolutionMinutes), bold: true },
    ]);
    canvas.table([
        { header: 'Prioritas', width: 1.3 },
        { header: 'Tiket', width: 1, align: 'right' },
        { header: 'Dinilai', width: 1, align: 'right' },
        { header: 'Memenuhi', width: 1, align: 'right' },
        { header: 'Melewati', width: 1, align: 'right' },
        { header: '% SLA', width: 1, align: 'right' },
        { header: 'Respon awal tepat waktu', width: 1.3, align: 'right' },
        { header: 'Rata-rata selesai', width: 1.2, align: 'right' },
    ], slaRows);

    const folded = [o.byCategory, o.byDepartment].some((rows) => rows.some((r) => r.key === '__other__'));
    canvas.section('Kategori dan departemen pemohon',
        folded ? `${fmtInt(BREAKDOWN_LIMIT)} kelompok teratas; sisanya digabung sebagai Lainnya.` : undefined, 120);
    canvas.barGroups([
        { title: 'Per kategori', rows: barRows(o.byCategory) },
        { title: 'Per departemen pemohon', rows: barRows(o.byDepartment) },
    ]);
    breakdownTable(canvas, 'Per tim', o.byTeam);
    breakdownTable(canvas, 'Per site', o.bySite);

    canvas.section('Kinerja teknisi', DURATION_NOTE, 90);
    canvas.table(agentTableColumns(), agentTableRows(o), 'Belum ada tiket yang ditugaskan pada periode ini.', 'Kinerja teknisi');

    drawBreachedList(canvas, o);
}

function drawBreachedList(canvas: ReportCanvas, o: ReportOverview): void {
    const total = o.attention.breachedTotal;
    canvas.section('Tiket melewati SLA',
        total ? `${fmtInt(total)} tiket, diurutkan dari yang paling lama lewat. Lewat SLA dihitung dalam jam kerja.` : undefined, 70);
    canvas.table(ticketColumns(), ticketRows(o.attention.breached), 'Tidak ada tiket yang melewati SLA pada periode ini.', 'Tiket melewati SLA');
}

/** Landscape report per technician: the team table, then one block per technician. */
export function drawOverviewAgents(canvas: ReportCanvas, o: ReportOverview): void {
    const t = o.agentTotals;
    const p = o.previous;
    canvas.kpis([
        { label: 'Teknisi', value: fmtInt(o.agents.length), note: `${fmtInt(t.assigned)} tiket ditugaskan` },
        { label: 'Selesai', value: fmtInt(t.resolved), note: `${fmtPct(t.resolutionRate)} penyelesaian`, tone: toneForRate(t.resolutionRate) },
        { label: 'Masih berjalan', value: fmtInt(t.pending), tone: t.pending > 0 ? 'warn' : 'good', note: t.pending > 0 ? 'perlu ditindaklanjuti' : 'tidak ada antrean' },
        { label: 'Kepatuhan SLA', value: fmtPct(t.slaRate), note: `${fmtInt(t.slaBreached)} melewati SLA`, tone: t.slaBreached > 0 ? toneForRate(t.slaRate) : 'good', delta: wrapped(rateDelta(t.slaRate, p.slaRate, o.previousPeriod.shortLabel)) },
        { label: 'Respon awal tepat waktu', value: fmtPct(t.firstResponseRate), note: `rata-rata ${fmtWorkMinutes(t.avgResponseMinutes)}`, tone: toneForRate(t.firstResponseRate) },
    ]);

    canvas.section('Ringkasan per teknisi', `Diurutkan dari tiket selesai terbanyak. ${DURATION_NOTE}`, 90);
    canvas.table(agentTableColumns(), agentTableRows(o), 'Belum ada tiket yang ditugaskan pada periode ini.', 'Ringkasan per teknisi');
    if (o.agentMonthly.length > 0 && o.agents.length > 0) {
        monthTable(canvas, o.agentMonthly, { total: t.assigned, cancelled: 0, resolved: t.resolved, pending: t.pending, resolutionRate: t.resolutionRate }, false);
    }

    if (o.agents.length > 0) {
        canvas.section('Beban kerja', 'Tiket selesai dan yang masih berjalan per teknisi.', 100);
        canvas.barGroups([
            { title: 'Selesai', rows: o.agents.map((a) => ({ label: a.name, value: a.resolved, color: INK.green })) },
            { title: 'Masih berjalan', rows: o.agents.map((a) => ({ label: a.name, value: a.pending, color: INK.amber })) },
        ]);
    }

    if (o.agents.length > 0) {
        const priorities = o.slaByPriority.filter((p) => p.total > 0);
        const slaText = (met: number, evaluated: number, rate: number | null): Cell =>
            evaluated === 0 ? muted('—') : { ...rateCell(rate), text: `${fmtPct(rate)} (${met}/${evaluated})` };
        const columns: Column[] = [{ header: 'Teknisi', width: 2.6 }, ...priorities.map((p) => ({ header: p.label, width: 1.4, align: 'right' as const })), { header: 'Semua prioritas', width: 1.5, align: 'right' }];
        const rows = o.agents.map((a): Cell[] => [
            { text: a.name },
            ...priorities.map((p) => {
                const r = a.byPriority.find((b) => b.priority === p.priority);
                return r ? slaText(r.slaMet, r.slaEvaluated, r.slaRate) : muted('—');
            }),
            slaText(a.slaMet, a.slaEvaluated, a.slaRate),
        ]);
        // The whole table starts on the page that can hold it, so it is not split.
        canvas.section('Kepatuhan SLA per prioritas', 'Persentase memenuhi SLA, dengan jumlah memenuhi dari yang dinilai.', canvas.tableHeight(columns, rows));
        canvas.table(columns, rows, undefined, 'Kepatuhan SLA per prioritas');
    }

    drawBreachedList(canvas, o);
}

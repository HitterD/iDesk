import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, ComposedChart, Area, Line, Tooltip, XAxis, YAxis } from 'recharts';
import { LineChart } from 'lucide-react';
import { ResponsiveChart } from '@/components/ui/responsive-chart';
import { cn } from '@/lib/utils';
import { daySlashLabel, lineAxis } from '@/features/dashboard/components/dashboardChart';
import { DASH_COLORS, DashChartTable, DashEmpty, DashLegend, DashTooltip, PRIORITY_DOT, cssVars, type ChartSeries } from '@/features/dashboard/components/DashboardParts';
import type { Delta } from '../overview/format';
import { fmtCount, fmtWorkMinutes, priorityLabel, statusLabel } from '../overview/format';
import type { OverviewBreakdownRow, OverviewDay, OverviewTicketRef } from '../overview/types';

/** "+12 vs Nov" under a KPI, green when the change is good news, red when it is not. */
export const DeltaLine: React.FC<{ delta?: Delta }> = ({ delta }) => delta
    ? <span className={cn('rep-delta', `is-${delta.tone}`)}>{delta.text}</span>
    : null;

interface KpiProps {
    label: string;
    value: React.ReactNode;
    note?: React.ReactNode;
    delta?: Delta;
    tone?: 'neutral' | 'green' | 'amber' | 'red' | 'blue';
    loading?: boolean;
}

/** KPI card: the figure, one short line of context, and the change against the previous period. */
export const Kpi: React.FC<KpiProps> = ({ label, value, note, delta, tone = 'neutral', loading }) => (
    <div className={cn('rep-kpi', `is-${tone}`)}>
        <span className="rep-kpi-label">{label}</span>
        {loading ? <i className="dash-sk is-num" aria-hidden="true" /> : <b className="rep-kpi-value">{value}</b>}
        {note && <span className="rep-kpi-note">{note}</span>}
        {!loading && <DeltaLine delta={delta} />}
    </div>
);

/** Daily series: tickets in, and how many of that day's tickets are done or still open now. */
export const TREND_IN = 'Masuk';
export const TREND_DONE = 'Kini selesai';
export const TREND_OPEN = 'Masih berjalan';
export const TREND_CAPTION = 'Tiket masuk per hari, dan dari tiket hari itu berapa yang kini selesai atau masih berjalan';
const ORANGE_HEX = '#e8890c';
const TREND_SERIES: readonly ChartSeries[] = [
    { key: 'created', name: TREND_IN, color: '#3d63b8' },
    { key: 'resolved', name: TREND_DONE, color: '#2fb350' },
    { key: 'pending', name: TREND_OPEN, color: ORANGE_HEX },
];
const SPARSE_AFTER = 12;
const HALF_BAND = 0.5;

export const OverviewTrend: React.FC<{ daily: readonly OverviewDay[] }> = ({ daily }) => {
    const rows = useMemo(() => daily.map((d, x) => ({ ...d, x, label: daySlashLabel(d.date) })), [daily]);
    const peak = Math.max(0, ...daily.map((d) => d.created));
    if (peak === 0) return <DashEmpty icon={<LineChart aria-hidden="true" />}>Belum ada tiket pada periode ini.</DashEmpty>;
    const axis = lineAxis(peak);
    const step = Math.ceil(rows.length / SPARSE_AFTER);
    const ticks = rows.filter((_, i) => i % step === 0).map((r) => r.x);
    return (
        <figure className="dash-chart" aria-label="Tren tiket harian">
            <DashLegend series={TREND_SERIES} />
            <div className="dash-plot">
                <div className="dash-plot-inner">
                    <ResponsiveChart width="100%" height="100%">
                        <ComposedChart data={rows} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                            <CartesianGrid vertical={false} />
                            <XAxis dataKey="x" type="number" domain={[-HALF_BAND, rows.length - HALF_BAND]} ticks={ticks}
                                tickFormatter={(i: number) => rows[i]?.label ?? ''} tickLine={false} axisLine={false} tickMargin={6} allowDecimals={false} />
                            <YAxis width={28} tickLine={false} axisLine={false} allowDecimals={false} domain={[0, axis.max]} ticks={axis.ticks} />
                            <Tooltip cursor={{ stroke: 'var(--td-line-strong)', strokeDasharray: '3 3' }}
                                content={({ active, label, payload }) => <DashTooltip active={active} title={rows[Number(label)]?.label ?? ''} payload={payload as never} series={TREND_SERIES} />} />
                            <Area type="linear" dataKey="created" stroke="none" fill="#3d63b8" fillOpacity={0.1} isAnimationActive={false} tooltipType="none" legendType="none" activeDot={false} />
                            {TREND_SERIES.map((s) => (
                                <Line key={s.key} type="linear" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={rows.length <= 3}
                                    strokeDasharray={s.key === 'pending' ? '4 3' : undefined} isAnimationActive={false}
                                    activeDot={{ r: 4, strokeWidth: 2, stroke: 'hsl(var(--idesk-surface))' }} />
                            ))}
                        </ComposedChart>
                    </ResponsiveChart>
                </div>
            </div>
            <DashChartTable caption="Tanggal" labels={rows.map((r) => r.label)} series={TREND_SERIES} rows={rows as unknown as Record<string, number>[]} />
        </figure>
    );
};

/** One row per group: total, a bar split into done and still open, and how many went past SLA. */
export const BreakdownList: React.FC<{ rows: readonly OverviewBreakdownRow[]; label: string }> = ({ rows, label }) => {
    const max = Math.max(1, ...rows.map((r) => r.total));
    if (!rows.length) return <p className="res-muted">Belum ada tiket.</p>;
    return (
        <ul className="rep-bd" aria-label={label}>
            {rows.map((r) => (
                <li key={r.key} title={`${r.label}: ${r.total} tiket, ${r.resolved} selesai, ${r.pending} masih berjalan${r.slaBreached ? `, ${r.slaBreached} lewat SLA` : ''}`}>
                    <span className="rep-bd-name">{r.label}</span>
                    <span className="rep-bd-track" aria-hidden="true">
                        <i className="is-done" style={cssVars({ '--w': `${(r.resolved / max) * 100}%` })} />
                        <i className="is-open" style={cssVars({ '--w': `${(r.pending / max) * 100}%` })} />
                    </span>
                    <b className="rep-bd-total">{fmtCount(r.total)}</b>
                    <span className={cn('rep-bd-sla', r.slaBreached > 0 && 'is-bad')}>{r.slaBreached > 0 ? `${r.slaBreached} lewat SLA` : ''}</span>
                </li>
            ))}
        </ul>
    );
};

export const BreakdownLegend: React.FC = () => (
    <p className="rep-bd-legend"><span><i className="is-done" />Selesai</span><span><i className="is-open" />Masih berjalan</span></p>
);

export const PriorityDot: React.FC<{ priority: string }> = ({ priority }) => (
    <span className="rep-pri"><i style={cssVars({ '--c': PRIORITY_DOT[priority] ?? DASH_COLORS.gray })} aria-hidden="true" />{priorityLabel(priority)}</span>
);

/** A short list of tickets, each opening the ticket. `kind` picks the figure on the right: time past SLA or age so far. */
export const TicketList: React.FC<{ tickets: readonly OverviewTicketRef[]; kind: 'overdue' | 'age'; empty: string }> = ({ tickets, kind, empty }) => {
    if (!tickets.length) return <p className="res-muted rep-empty-line">{empty}</p>;
    return (
        <ol className="rep-tl">
            {tickets.map((t) => (
                <li key={t.id}>
                    <Link to={`/tickets/${t.id}`} className="rep-tl-link">
                        <span className="rep-tl-main">
                            <span className="rep-tl-no">{t.ticketNumber}</span>
                            <span className="rep-tl-title">{t.title}</span>
                            <span className="rep-tl-meta"><PriorityDot priority={t.priority} /> · {statusLabel(t.status)} · {t.assignee ?? 'Belum ada teknisi'}</span>
                        </span>
                        <span className={cn('rep-tl-fig', kind === 'overdue' && 'is-bad')}>
                            {kind === 'overdue' ? `lewat ${fmtWorkMinutes(t.overdueMinutes)}` : fmtWorkMinutes(t.ageMinutes)}
                            <small>{kind === 'overdue' ? 'dari target' : 'jam kerja berjalan'}</small>
                        </span>
                    </Link>
                </li>
            ))}
        </ol>
    );
};

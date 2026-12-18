import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Star, Users } from 'lucide-react';
import { ResEmpty, ResSkeletonRows } from '@/components/resources/ResourceParts';
import { DashAvatar, DashPanel } from '@/features/dashboard/components/DashboardParts';
import { cn } from '@/lib/utils';
import { fmtCount, fmtRate, fmtWorkMinutes } from '../overview/format';
import type { OverviewAgentRow, OverviewAgentTotals, ReportOverview } from '../overview/types';
import { BreakdownLegend, BreakdownList, PriorityDot, TicketList } from './OverviewParts';
import { OverviewKpis } from './SummaryTab';

type SortKey = 'name' | 'assigned' | 'resolved' | 'resolutionRate' | 'pending' | 'avgResponseMinutes' | 'avgResolutionMinutes' | 'slaRate' | 'slaBreached' | 'ratingAvg';
interface Column { key: SortKey; label: string; hint?: string; num?: boolean; mobile?: boolean }

const COLUMNS: readonly Column[] = [
    { key: 'name', label: 'Teknisi', mobile: true },
    { key: 'assigned', label: 'Tugas', num: true },
    { key: 'resolved', label: 'Selesai', num: true, mobile: true },
    { key: 'resolutionRate', label: '% Selesai', num: true },
    { key: 'pending', label: 'Masih berjalan', num: true },
    { key: 'avgResponseMinutes', label: 'Respon awal', hint: 'rata-rata · % tepat', num: true },
    { key: 'avgResolutionMinutes', label: 'Durasi selesai', hint: 'jam kerja', num: true },
    { key: 'slaRate', label: '% SLA', num: true, mobile: true },
    { key: 'slaBreached', label: 'Lewat SLA', num: true },
    { key: 'ratingAvg', label: 'Rating', num: true },
];
/** Shorter is better for durations, so they sort ascending first. */
const ASC_FIRST: ReadonlySet<SortKey> = new Set(['name', 'avgResponseMinutes', 'avgResolutionMinutes', 'slaBreached', 'pending']);

function sortAgents(rows: readonly OverviewAgentRow[], key: SortKey, dir: 'asc' | 'desc'): OverviewAgentRow[] {
    const sign = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        if (key === 'name') return sign * a.name.localeCompare(b.name, 'id');
        const av = a[key];
        const bv = b[key];
        // Unmeasured values always go last, whichever way the column sorts.
        if (av == null && bv == null) return a.name.localeCompare(b.name, 'id');
        if (av == null) return 1;
        if (bv == null) return -1;
        return sign * (av - bv) || b.resolved - a.resolved || a.name.localeCompare(b.name, 'id');
    });
}

const Rating: React.FC<{ avg: number | null; count: number }> = ({ avg, count }) => avg == null
    ? <span className="res-muted">—</span>
    : <span className="rep-rating"><Star aria-hidden="true" />{avg.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}<small>({count})</small></span>;

const Cells: React.FC<{ r: OverviewAgentTotals }> = ({ r }) => (
    <>
        <td className="is-num rep-hide-m">{fmtCount(r.assigned)}</td>
        <td className="is-num">{fmtCount(r.resolved)}</td>
        <td className="is-num rep-hide-m">{fmtRate(r.resolutionRate)}</td>
        <td className="is-num rep-hide-m">{fmtCount(r.pending)}</td>
        <td className="is-num rep-hide-m">{fmtWorkMinutes(r.avgResponseMinutes)}<small className="rep-sub">{fmtRate(r.firstResponseRate)} tepat</small></td>
        <td className="is-num rep-hide-m">{fmtWorkMinutes(r.avgResolutionMinutes)}</td>
        <td className="is-num"><b>{fmtRate(r.slaRate)}</b></td>
        <td className={cn('is-num rep-hide-m', r.slaBreached > 0 && 'is-bad')}>{r.slaBreached}</td>
        <td className="is-num rep-hide-m"><Rating avg={r.ratingAvg} count={r.ratingCount} /></td>
    </>
);

const AgentDetail: React.FC<{ a: OverviewAgentRow }> = ({ a }) => (
    <div className="rep-agent-detail">
        <div>
            <h4>Per prioritas</h4>
            <table className="rep-table is-compact">
                <thead><tr><th scope="col">Prioritas</th><th scope="col" className="is-num">Tugas</th><th scope="col" className="is-num">Selesai</th><th scope="col" className="is-num">% SLA</th></tr></thead>
                <tbody>
                    {a.byPriority.filter((p) => p.assigned > 0).map((p) => (
                        <tr key={p.priority}>
                            <th scope="row"><PriorityDot priority={p.priority} /></th>
                            <td className="is-num">{p.assigned}</td><td className="is-num">{p.resolved}</td>
                            <td className="is-num">{p.slaRate == null ? '—' : `${fmtRate(p.slaRate)} (${p.slaMet}/${p.slaEvaluated})`}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <dl className="rep-agent-mobile">
                <div><dt>Tugas</dt><dd>{a.assigned}</dd></div>
                <div><dt>Masih berjalan</dt><dd>{a.pending}</dd></div>
                <div><dt>Respon awal</dt><dd>{fmtWorkMinutes(a.avgResponseMinutes)} · {fmtRate(a.firstResponseRate)} tepat</dd></div>
                <div><dt>Durasi selesai</dt><dd>{fmtWorkMinutes(a.avgResolutionMinutes)}</dd></div>
                <div><dt>Rating</dt><dd><Rating avg={a.ratingAvg} count={a.ratingCount} /></dd></div>
            </dl>
        </div>
        <div>
            <h4>Melewati SLA ({a.slaBreached})</h4>
            <TicketList tickets={a.breachedTickets} kind="overdue" empty="Tidak ada tiket yang melewati SLA." />
        </div>
    </div>
);

interface AgentsTabProps { o?: ReportOverview; loading: boolean }

export const AgentsTab: React.FC<AgentsTabProps> = ({ o, loading }) => {
    const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'resolved', dir: 'desc' });
    const [open, setOpen] = useState<string | null>(null);
    const agents = useMemo(() => sortAgents(o?.agents ?? [], sort.key, sort.dir), [o, sort]);
    const workload = useMemo(() => [...(o?.agents ?? [])].sort((a, b) => b.assigned - a.assigned).map((a) => ({
        key: a.agentId, label: a.name, total: a.assigned, resolved: a.resolved, pending: a.pending, slaBreached: a.slaBreached,
    })), [o]);
    const onSort = (key: SortKey) => setSort((s) => s.key === key
        ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: ASC_FIRST.has(key) ? 'asc' : 'desc' });

    if (!loading && o && o.agents.length === 0) {
        return (
            <>
                <OverviewKpis o={o} loading={false} />
                <div className="res-table"><ResEmpty icon={Users} title="Belum ada tugas teknisi">Belum ada tiket yang ditugaskan ke teknisi pada periode dan cakupan ini.</ResEmpty></div>
            </>
        );
    }
    return (
        <>
            <OverviewKpis o={o} loading={loading} />
            <DashPanel title="Kinerja per teknisi" className="mb-3">
                <p className="dash-panel-sub">Klik nama teknisi untuk melihat rincian per prioritas dan tiket yang melewati SLA. Klik judul kolom untuk mengurutkan.</p>
                {loading || !o ? <ResSkeletonRows rows={5} /> : (
                    <div className="rep-table-wrap">
                        <table className="rep-table is-agents">
                            <caption className="sr-only">Kinerja per teknisi</caption>
                            <thead><tr>
                                {COLUMNS.map((c) => {
                                    const on = sort.key === c.key;
                                    return (
                                        <th key={c.key} scope="col" className={cn(c.num && 'is-num', !c.mobile && 'rep-hide-m')}
                                            aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                                            <button type="button" className={cn('rep-sort', on && 'is-on')} onClick={() => onSort(c.key)}>
                                                <span>{c.label}{c.hint && <small>{c.hint}</small>}</span>
                                                {on && (sort.dir === 'asc' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />)}
                                            </button>
                                        </th>
                                    );
                                })}
                            </tr></thead>
                            <tbody>
                                {agents.map((a) => {
                                    const expanded = open === a.agentId;
                                    return (
                                        <React.Fragment key={a.agentId}>
                                            <tr className={cn('rep-agent-row', expanded && 'is-open')}>
                                                <th scope="row">
                                                    <button type="button" className="rep-agent-btn" aria-expanded={expanded} aria-controls={`agent-${a.agentId}`}
                                                        onClick={() => setOpen(expanded ? null : a.agentId)}>
                                                        <ChevronRight aria-hidden="true" className="rep-chev" />
                                                        <DashAvatar name={a.name || '?'} />
                                                        <span>{a.name}</span>
                                                    </button>
                                                </th>
                                                <Cells r={a} />
                                            </tr>
                                            {expanded && (
                                                <tr className="rep-agent-more" id={`agent-${a.agentId}`}>
                                                    <td colSpan={COLUMNS.length}><AgentDetail a={a} /></td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                            <tfoot><tr><th scope="row">Total tim</th><Cells r={o.agentTotals} /></tr></tfoot>
                        </table>
                    </div>
                )}
                <p className="rep-foot">Total tim menghitung tiap tiket sekali. Respon awal dan durasi dalam jam kerja.</p>
            </DashPanel>
            <DashPanel title="Beban kerja">
                <p className="dash-panel-sub">Tiket yang ditugaskan ke tiap teknisi pada periode ini</p>
                {loading || !o ? <ResSkeletonRows rows={4} /> : <><BreakdownList label="Beban kerja per teknisi" rows={workload} /><BreakdownLegend /></>}
            </DashPanel>
        </>
    );
};

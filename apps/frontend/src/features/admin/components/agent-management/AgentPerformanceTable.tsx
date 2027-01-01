import { Fragment, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PresenceDot } from '@/components/ui/PresenceDot';
import { ResRow, ResTable } from '@/components/resources/ResourceParts';
import { DashAvatar } from '@/features/dashboard/components/DashboardParts';
import { agentDashboardPath, isAgentRole } from '@/lib/roleHome';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/useAuth';
import { AgentRatings, Stars } from './AgentRatings';
import { CheckBox, SortButton, ariaSort } from './ListControls';
import { AGENT_CAPACITY_POINTS, loadPercent, loadTone, slaTone, type AgentPerformance, type PerformanceSortKey } from './agent-performance';
import { getRoleLabel, highlightText } from './agent-utils';
import type { SortDirection } from './user-views';
import '@/components/management/management.css';

/** Checkbox, agent, load, five numbers, details. */
const AGENT_COLS = '36px minmax(190px,1.5fr) minmax(150px,1.1fr) 76px 76px 76px 70px 80px 36px';
/** A card on a phone: checkbox, name and details button; the load bar; then the five numbers side by side. */
const AGENT_COLS_MOBILE = 'repeat(10,minmax(0,1fr))';
const COLUMNS: ReadonlyArray<{ key: PerformanceSortKey; label: string }> = [
    { key: 'fullName', label: 'Agent' },
    { key: 'load', label: 'Beban' },
    { key: 'openTickets', label: 'Terbuka' },
    { key: 'inProgressTickets', label: 'Diproses' },
    { key: 'resolvedThisMonth', label: 'Selesai' },
    { key: 'slaCompliance', label: 'SLA' },
    { key: 'rating', label: 'Rating' },
];
/** Who the server lets open another agent's dashboard. */
const DASHBOARD_VIEWER_ROLES: readonly string[] = ['ADMIN', 'MANAGER'];

interface AgentPerformanceTableProps {
    agents: readonly AgentPerformance[];
    search: string;
    sort: PerformanceSortKey;
    direction: SortDirection;
    onSort: (key: PerformanceSortKey) => void;
    comparedIds: ReadonlySet<string>;
    onToggleCompared: (id: string) => void;
    onOpenAccount: (id: string) => void;
}

export function AgentPerformanceTable({ agents, search, sort, direction, onSort, comparedIds, onToggleCompared, onOpenAccount }: AgentPerformanceTableProps) {
    const [openId, setOpenId] = useState<string | null>(null);
    return (
        <ResTable label="Kinerja agent" cols={AGENT_COLS} colsMobile={AGENT_COLS_MOBILE} className="mg-u-list mg-a-list"
            head={(
                <>
                    <span><span className="sr-only">Bandingkan</span></span>
                    {COLUMNS.map(({ key, label }) => (
                        <span key={key} aria-sort={ariaSort(key, sort, direction)}><SortButton column={key} sort={sort} direction={direction} onSort={onSort}>{label}</SortButton></span>
                    ))}
                    <span><span className="sr-only">Rincian</span></span>
                </>
            )}>
            {agents.map((agent) => {
                const isOpen = agent.id === openId;
                const detailId = `agent-detail-${agent.id}`;
                const isCompared = comparedIds.has(agent.id);
                return (
                    <Fragment key={agent.id}>
                        <ResRow className={cn('is-static', isCompared && 'is-selected')}>
                            <span className="mg-a-pick"><CheckBox checked={isCompared} onClick={() => onToggleCompared(agent.id)} label={`Bandingkan ${agent.fullName}`} /></span>
                            <div className="queue-person mg-a-person">
                                <span className="relative flex-none res-hide-m">
                                    <DashAvatar name={agent.fullName} />
                                    <PresenceDot userId={agent.id} userName={agent.fullName} size="sm" ringed className="absolute -bottom-0.5 -right-0.5" />
                                </span>
                                <div className="min-w-0"><b>{highlightText(agent.fullName, search.trim())}</b><small>{getRoleLabel(agent.role)} · {agent.site?.code ?? 'Tanpa site'}</small></div>
                            </div>
                            <span className="mg-a-load"><LoadBar load={agent.load} /></span>
                            {figure('Terbuka', agent.openTickets)}
                            {figure('Diproses', agent.inProgressTickets)}
                            {figure('Selesai', agent.resolvedThisMonth)}
                            {figure('SLA', <span className={`is-${slaTone(agent.slaCompliance)}`}>{agent.slaCompliance}%</span>)}
                            {figure('Rating', <Stars value={agent.rating} />)}
                            <span className="mg-a-more-btn">
                                <button type="button" className="res-icon-btn" aria-expanded={isOpen} aria-controls={detailId} aria-label={`Rincian ${agent.fullName}`}
                                    onClick={() => setOpenId(isOpen ? null : agent.id)}>
                                    {isOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                                </button>
                            </span>
                        </ResRow>
                        {isOpen && (
                            <div role="row" className="res-row-detail res-row-drawer">
                                <div role="cell" aria-colspan={COLUMNS.length + 2} id={detailId}><AgentDetail agent={agent} onOpenAccount={() => onOpenAccount(agent.id)} /></div>
                            </div>
                        )}
                    </Fragment>
                );
            })}
        </ResTable>
    );
}

/** A number with its own label where there is no column head above it. A plain span, so the row makes it a cell. */
const figure = (label: string, value: ReactNode) => (
    <span className="mg-a-fig"><small className="mg-u-label" aria-hidden="true">{label}</small><span className="mg-a-num">{value}</span></span>
);

function LoadBar({ load }: { load: number }) {
    return (
        <>
            <span className={`mg-a-meter is-${loadTone(load)}`} aria-hidden="true"><i style={{ width: `${loadPercent(load)}%` }} /></span>
            <span className="tabular-nums">{load} dari {AGENT_CAPACITY_POINTS}</span>
        </>
    );
}

function AgentDetail({ agent, onOpenAccount }: { agent: AgentPerformance; onOpenAccount: () => void }) {
    const viewerRole = useAuth((state) => state.user?.role);
    const canOpenDashboard = isAgentRole(agent.role) && DASHBOARD_VIEWER_ROLES.includes(viewerRole ?? '');
    const figures: ReadonlyArray<readonly [string, string]> = [
        ['Selesai minggu ini', String(agent.resolvedThisWeek)],
        ['Selesai bulan ini', String(agent.resolvedThisMonth)],
        ['Beban sekarang', `${agent.load} dari ${AGENT_CAPACITY_POINTS} poin`],
        ['SLA terpenuhi', `${agent.slaCompliance}%`],
        ['Poin appraisal', String(agent.appraisalPoints ?? 0)],
    ];
    return (
        <div className="mg-a-detail">
            <section>
                <h3>Rincian</h3>
                <dl>{figures.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                <small>SLA dihitung dari semua tiket ber-SLA, bukan hanya bulan ini. Tiket yang sudah selesai dihitung terpenuhi.</small>
            </section>
            <section>
                <h3>Penilaian terbaru</h3>
                <AgentRatings agent={agent} />
            </section>
            <p className="mg-a-links">
                <button type="button" className="mg-u-link" onClick={onOpenAccount}>Buka akun</button>
                {canOpenDashboard && <Link className="mg-u-link" to={agentDashboardPath(agent.id)}>Lihat dashboard agent</Link>}
            </p>
        </div>
    );
}

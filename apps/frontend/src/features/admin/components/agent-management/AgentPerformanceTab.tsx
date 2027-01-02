import { useState } from 'react';
import { CircleCheck, CloudOff, Gauge, RefreshCw, Star, Timer, UserSearch } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { MgStat } from '@/components/management/MgmtParts';
import { ResEmpty, ResSkeletonRows } from '@/components/resources/ResourceParts';
import { AgentComparisonDialog } from './AgentComparisonDialog';
import { AgentFiltersToolbar } from './AgentFiltersToolbar';
import { AgentPerformanceTable } from './AgentPerformanceTable';
import {
    FULL_LOAD_PERCENT, MAX_COMPARED, MIN_COMPARED, PERFORMANCE_FIRST_DIRECTION, SLA_TARGET_PERCENT,
    formatRating, listAgents, summarize, type PerformanceFocus, type PerformanceSortKey,
} from './agent-performance';
import { useAgentPerformance } from './useAgentPerformance';
import type { SortDirection } from './user-views';

const SKELETON_ROWS = 6;
const ALL_SITES = 'ALL';
const FOCUS_TEXT: Record<PerformanceFocus, string> = { load: ' dengan beban penuh', sla: ` dengan SLA di bawah ${SLA_TARGET_PERCENT}%` };

interface AgentPerformanceTabProps {
    searchId: string;
    search: string;
    onSearchChange: (search: string) => void;
    sites: { code: string; name: string; id: string }[];
    site: string;
    /** The viewer may only see their own site. */
    isSiteLocked: boolean;
    onSiteChange: (site: string) => void;
    onResetFilters: () => void;
    onOpenAccount: (agentId: string) => void;
}

/** Who carries too much, who misses SLA, and how the agents compare. The fullest load is on top. */
export function AgentPerformanceTab({ searchId, search, onSearchChange, sites, site, isSiteLocked, onSiteChange, onResetFilters, onOpenAccount }: AgentPerformanceTabProps) {
    const { agents, isLoading, isError, refetch } = useAgentPerformance(site);
    const [focus, setFocus] = useState<PerformanceFocus | null>(null);
    const [sort, setSort] = useState<PerformanceSortKey>('load');
    const [direction, setDirection] = useState<SortDirection>(PERFORMANCE_FIRST_DIRECTION.load);
    const [comparedIds, setComparedIds] = useState<ReadonlySet<string>>(new Set());
    const [isComparing, setIsComparing] = useState(false);

    const totals = summarize(agents);
    const listed = listAgents(agents, { search, focus, sort, direction });
    const compared = agents.filter(({ id }) => comparedIds.has(id));
    const hasFilters = Boolean(search || focus) || (!isSiteLocked && site !== ALL_SITES);

    const toggleFocus = (next: PerformanceFocus) => setFocus((current) => (current === next ? null : next));
    const handleSort = (key: PerformanceSortKey) => {
        setDirection(key !== sort ? PERFORMANCE_FIRST_DIRECTION[key] : direction === 'ASC' ? 'DESC' : 'ASC');
        setSort(key);
    };
    const toggleCompared = (id: string) => {
        if (comparedIds.has(id)) return setComparedIds(new Set([...comparedIds].filter((other) => other !== id)));
        if (compared.length >= MAX_COMPARED) return void toast.info(`Paling banyak ${MAX_COMPARED} agent sekaligus.`);
        // Starts from the agents that are still on this page, so one left behind by a site change does not take a place.
        setComparedIds(new Set([...compared.map((agent) => agent.id), id]));
    };
    const reset = () => {
        setFocus(null);
        onResetFilters();
    };

    return (
        <>
            <section className="res-stats is-four" aria-label="Ringkasan agent">
                <MgStat icon={Gauge} tone="red" label="Beban penuh" sub={`${FULL_LOAD_PERCENT}% kapasitas atau lebih`} value={totals.fullLoad} isLoading={isLoading}
                    attention={totals.fullLoad > 0} active={focus === 'load'} onClick={() => toggleFocus('load')} />
                <MgStat icon={Timer} tone="amber" label={`SLA di bawah ${SLA_TARGET_PERCENT}%`} sub="Dari semua tiket ber-SLA" value={totals.lowSla} isLoading={isLoading}
                    attention={totals.lowSla > 0} active={focus === 'sla'} onClick={() => toggleFocus('sla')} />
                <MgStat icon={CircleCheck} tone="green" label="Tiket selesai" sub="Bulan ini, semua agent" value={totals.resolved} isLoading={isLoading} />
                <MgStat icon={Star} tone="navy" label="Rata-rata rating" sub={`Dari ${totals.ratingCount} penilaian`} value={formatRating(totals.rating)} isLoading={isLoading} />
            </section>

            <AgentFiltersToolbar
                searchId={searchId}
                searchPlaceholder="Cari nama atau email agent"
                searchQuery={search}
                isSearchPending={false}
                onSearchChange={onSearchChange}
                sites={sites}
                selectedSite={site}
                isAgentRole={isSiteLocked}
                onSiteChange={onSiteChange}
            />

            {isLoading && <div role="status" aria-label="Memuat kinerja agent" className="res-table"><ResSkeletonRows rows={SKELETON_ROWS} /></div>}
            {isError && (
                <div role="alert" className="res-table">
                    <ResEmpty icon={CloudOff} title="Kinerja agent gagal dimuat" cta={<Button variant="primary" onClick={() => void refetch()}><RefreshCw aria-hidden="true" />Coba lagi</Button>}>
                        Server tidak menjawab. Filter kamu tetap tersimpan.
                    </ResEmpty>
                </div>
            )}
            {!isLoading && !isError && (
                <>
                    <div className="mg-u-sum">
                        <span role="status">
                            <strong>{listed.length} agent</strong>{focus && FOCUS_TEXT[focus]}{sort === 'load' && direction === 'DESC' && listed.length > 1 && ', beban tertinggi di atas'}
                        </span>
                        {hasFilters && <button type="button" className="mg-u-link" onClick={reset}>Hapus semua filter</button>}
                        <CompareHint count={compared.length} onCompare={() => setIsComparing(true)} onClear={() => setComparedIds(new Set())} />
                    </div>
                    {listed.length > 0 ? (
                        <AgentPerformanceTable agents={listed} search={search} sort={sort} direction={direction} onSort={handleSort}
                            comparedIds={comparedIds} onToggleCompared={toggleCompared} onOpenAccount={onOpenAccount} />
                    ) : (
                        <div role="status" className="res-table">
                            <ResEmpty icon={UserSearch} title="Tidak ada agent di tampilan ini" cta={hasFilters && <Button variant="soft" onClick={reset}>Hapus semua filter</Button>}>
                                {hasFilters ? 'Coba hapus filter site atau pencarian.' : 'Belum ada akun dengan role agent.'}
                            </ResEmpty>
                        </div>
                    )}
                </>
            )}
            {isComparing && <AgentComparisonDialog agents={compared} onClose={() => setIsComparing(false)} />}
        </>
    );
}

function CompareHint({ count, onCompare, onClear }: { count: number; onCompare: () => void; onClear: () => void }) {
    if (count === 0) return <span className="mg-u-sum-tip">Centang {MIN_COMPARED} atau {MAX_COMPARED} agent untuk membandingkan</span>;
    return (
        <span className="mg-u-sum-tip">
            <span role="status">{count} dipilih</span>
            <button type="button" className="mg-u-link" onClick={onCompare} disabled={count < MIN_COMPARED}>Bandingkan</button>
            <button type="button" className="mg-u-link" onClick={onClear}>Batal pilih</button>
        </span>
    );
}

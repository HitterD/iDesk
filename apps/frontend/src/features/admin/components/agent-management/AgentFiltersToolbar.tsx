import { Search, X, Trash2, ChevronDown, LayoutGrid, Rows3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { PaginationMeta } from '@/types/admin.types';
import { ROLE_ORDER, getRoleConfig, getRoleLabel, type UserRoleKey } from './agent-types';
import { STATUS_FILTER_LABELS, STATUS_FILTERS, type StatusFilter } from './useAgentPageParams';

type RoleFilter = 'ALL' | UserRoleKey;

/** "All Roles" first, then every assignable role, most-privileged first. */
const ROLE_FILTERS: RoleFilter[] = ['ALL', ...[...ROLE_ORDER].reverse()];

interface AgentFiltersToolbarProps {
    /** id of the search input; the two tabs each have their own box. */
    searchId: string;
    searchPlaceholder: string;
    searchQuery: string;
    /** True while the typed search has not been sent yet. */
    isSearchPending: boolean;
    onSearchChange: (value: string) => void;
    sites: { code: string; name: string; id: string }[];
    selectedSite: string;
    isAgentRole: boolean;
    onSiteChange: (site: string) => void;
    siteCounts?: Record<string, number>;
    /** Role filter, shown when given. */
    role?: { selected: RoleFilter; onChange: (role: RoleFilter) => void; meta: PaginationMeta | undefined };
    /** Account status filter, shown when given. */
    status?: { selected: StatusFilter; onChange: (status: StatusFilter) => void };
    /** Grid/table switch, shown when given. */
    view?: { mode: 'grid' | 'table'; onChange: (mode: 'grid' | 'table') => void };
    /** Bulk delete for checked rows, shown when given. */
    bulk?: { selectedCount: number; onDelete: () => void };
}

export function AgentFiltersToolbar({
    searchId,
    searchPlaceholder,
    searchQuery,
    isSearchPending,
    onSearchChange,
    sites,
    selectedSite,
    isAgentRole,
    onSiteChange,
    siteCounts,
    role,
    status,
    view,
    bulk,
}: AgentFiltersToolbarProps) {
    const siteLabel = sites.find((s) => s.code === selectedSite)?.code ?? selectedSite;
    const siteText = selectedSite === 'ALL' ? 'Semua' : siteLabel;
    return (
        <div className="res-filters">
            <label className="queue-field" htmlFor={searchId}>
                <Search aria-hidden="true" />
                <input id={searchId} type="search" placeholder={searchPlaceholder} value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)} aria-label={searchPlaceholder} />
                {searchQuery && isSearchPending && (
                    <span role="status" aria-label="Mencari" className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin motion-reduce:animate-none" />
                )}
                {searchQuery && (
                    <button type="button" className="queue-field-clear" onClick={() => onSearchChange('')} aria-label="Hapus pencarian" title="Hapus pencarian"><X aria-hidden="true" /></button>
                )}
            </label>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" className="queue-pop" aria-label={`Filter site: ${siteText}`} disabled={isAgentRole}>
                        <span className="queue-pop-k">Site</span><span className="queue-pop-v">{siteText}</span><ChevronDown aria-hidden="true" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" variant="compact" className="res-pop-menu" aria-label="Filter site">
                    <DropdownMenuRadioGroup value={selectedSite} onValueChange={onSiteChange}>
                        {sites.map((site) => (
                            <DropdownMenuRadioItem key={site.code} value={site.code}>
                                <span title={site.name}>{site.code === 'ALL' ? 'Semua' : site.code}</span>
                                {siteCounts && <span className="ml-auto pl-3 res-muted tabular-nums">{siteCounts[site.code] || 0}</span>}
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            {role && <RoleFilterMenu {...role} />}
            {status && (
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" className="queue-pop" aria-label={`Filter status: ${STATUS_FILTER_LABELS[status.selected]}`}>
                            <span className="queue-pop-k">Status</span><span className="queue-pop-v">{STATUS_FILTER_LABELS[status.selected]}</span><ChevronDown aria-hidden="true" />
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="res-pop-menu" aria-label="Filter status">
                        <DropdownMenuRadioGroup value={status.selected} onValueChange={(v) => status.onChange(v as StatusFilter)}>
                            {STATUS_FILTERS.map((value) => (
                                <DropdownMenuRadioItem key={value} value={value}>{STATUS_FILTER_LABELS[value]}</DropdownMenuRadioItem>
                            ))}
                        </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
            {view && (
                <SegmentedControl aria-label="Mode tampilan" className="dash-seg" value={view.mode} onValueChange={view.onChange} options={[
                    { value: 'table', label: <span className="mg-hide-sm">Tabel</span>, icon: Rows3, ariaLabel: 'Tampilan tabel' },
                    { value: 'grid', label: <span className="mg-hide-sm">Grid</span>, icon: LayoutGrid, ariaLabel: 'Tampilan kartu' },
                ]} />
            )}
            {bulk && bulk.selectedCount > 0 && (
                <>
                    <span className="res-spacer" />
                    <span role="status" className="res-muted whitespace-nowrap">{bulk.selectedCount} dipilih</span>
                    <Button variant="danger" onClick={bulk.onDelete} aria-label={`Hapus ${bulk.selectedCount} user yang dipilih`}>
                        <Trash2 aria-hidden="true" />Hapus
                    </Button>
                </>
            )}
        </div>
    );
}

function RoleFilterMenu({ selected, onChange, meta }: NonNullable<AgentFiltersToolbarProps['role']>) {
    const roleText = selected === 'ALL' ? 'Semua' : getRoleLabel(selected);
    const roleCount = (r: RoleFilter) => r === 'ALL'
        ? (meta?.total ?? 0)
        : (meta?.roleCounts?.[r as keyof typeof meta.roleCounts] ?? 0);
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button type="button" className="queue-pop" aria-label={`Filter role: ${roleText}`}>
                    <span className="queue-pop-k">Role</span><span className="queue-pop-v">{roleText}</span><ChevronDown aria-hidden="true" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="res-pop-menu" aria-label="Filter role">
                <DropdownMenuRadioGroup value={selected} onValueChange={(v) => onChange(v as RoleFilter)}>
                    {ROLE_FILTERS.map((r) => {
                        const count = roleCount(r);
                        const RoleIcon = getRoleConfig(r).icon;
                        return (
                            <DropdownMenuRadioItem key={r} value={r} disabled={count === 0 && r !== 'ALL' && r !== selected}>
                                {r !== 'ALL' && <RoleIcon className="w-3.5 h-3.5" aria-hidden="true" />}
                                {r === 'ALL' ? 'Semua role' : getRoleLabel(r)}
                                <span className="ml-auto pl-3 res-muted tabular-nums">{count}</span>
                            </DropdownMenuRadioItem>
                        );
                    })}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

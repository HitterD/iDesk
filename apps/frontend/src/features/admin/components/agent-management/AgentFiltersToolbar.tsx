import { Search, X, ChevronDown, LayoutGrid, Rows3, SlidersHorizontal } from 'lucide-react';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { PaginationMeta } from '@/types/admin.types';
import { ROLE_ORDER, getRoleConfig, getRoleLabel } from './agent-types';
import type { RoleFilter } from './useAgentPageParams';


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
    /** One button for every filter on a phone, in place of the menus, shown when given. */
    sheet?: { activeCount: number; onOpen: () => void };
    /** Grid/table switch, shown when given. */
    view?: { mode: 'grid' | 'table'; onChange: (mode: 'grid' | 'table') => void };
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
    view,
    sheet,
}: AgentFiltersToolbarProps) {
    const siteLabel = sites.find((s) => s.code === selectedSite)?.code ?? selectedSite;
    const siteText = selectedSite === 'ALL' ? 'Semua' : siteLabel;
    return (
        <div className={cn('res-filters', sheet && 'mg-u-filters')}>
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
                {!searchQuery && <kbd className="mg-u-kbd" title="Tekan / untuk mencari" aria-hidden="true">/</kbd>}
            </label>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" className={cn('queue-pop', sheet && 'mg-hide-sm', selectedSite !== 'ALL' && !isAgentRole && 'is-on')} aria-label={`Filter site: ${siteText}`} disabled={isAgentRole}>
                        <span className="queue-pop-k">Site</span><span className="queue-pop-v">{siteText}</span><ChevronDown aria-hidden="true" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" variant="compact" className="res-pop-menu" aria-label="Filter site">
                    <DropdownMenuRadioGroup value={selectedSite} onValueChange={onSiteChange}>
                        {sites.map((site) => (
                            <DropdownMenuRadioItem key={site.code} value={site.code}>
                                <span title={site.name}>{site.code === 'ALL' ? 'Semua' : site.code}</span>
                                {siteCounts && <span className="ml-auto pl-3 res-muted tabular-nums">{siteCounts[site.code] ?? (site.code === 'ALL' ? '' : 0)}</span>}
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            {role && <RoleFilterMenu {...role} />}
            {sheet && (
                <button type="button" className={cn('queue-pop mg-u-filter-btn', sheet.activeCount > 0 && 'is-on')} onClick={sheet.onOpen} aria-haspopup="dialog">
                    <SlidersHorizontal aria-hidden="true" /><span className="queue-pop-v">Filter{sheet.activeCount > 0 && ` · ${sheet.activeCount}`}</span>
                </button>
            )}
            {view && (
                <SegmentedControl aria-label="Mode tampilan" className="dash-seg" value={view.mode} onValueChange={view.onChange} options={[
                    { value: 'table', label: <span className="mg-hide-sm">Tabel</span>, icon: Rows3, ariaLabel: 'Tampilan tabel' },
                    { value: 'grid', label: <span className="mg-hide-sm">Grid</span>, icon: LayoutGrid, ariaLabel: 'Tampilan kartu' },
                ]} />
            )}
        </div>
    );
}

function RoleFilterMenu({ selected, onChange, meta }: NonNullable<AgentFiltersToolbarProps['role']>) {
    const roleText = selected === 'ALL' ? 'Semua' : getRoleLabel(selected);
    const roleCount = (r: RoleFilter) => r === 'ALL'
        ? Object.values(meta?.roleCounts ?? {}).reduce((sum, n) => sum + n, 0)
        : (meta?.roleCounts?.[r as keyof typeof meta.roleCounts] ?? 0);
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button type="button" className={cn('queue-pop mg-hide-sm', selected !== 'ALL' && 'is-on')} aria-label={`Filter role: ${roleText}`}>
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

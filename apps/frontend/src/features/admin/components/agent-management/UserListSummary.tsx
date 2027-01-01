import { Info } from 'lucide-react';
import { getRoleLabel } from './agent-types';
import type { UserListFilters } from './user-views';

interface UserListSummaryProps {
    total: number;
    filters: UserListFilters;
    /** Matches among deactivated accounts, which the current view leaves out. */
    inactiveMatches: number;
    hasFilters: boolean;
    onReset: () => void;
    onShowInactive: () => void;
}

/** What the list shows right now, in words, with the way back to everything. */
export function UserListSummary({ total, filters, inactiveMatches, hasFilters, onReset, onShowInactive }: UserListSummaryProps) {
    const parts = [
        filters.search && `“${filters.search}”`,
        filters.site !== 'ALL' && `site ${filters.site}`,
        filters.role !== 'ALL' && getRoleLabel(filters.role),
    ].filter(Boolean);
    const hasHiddenMatches = total > 0 && Boolean(filters.search) && filters.view !== 'inactive' && inactiveMatches > 0;

    return (
        <div className="mg-u-sum">
            <span role="status"><strong>{total.toLocaleString('id-ID')} user</strong>{parts.length > 0 && ` untuk ${parts.join(', ')}`}</span>
            {hasFilters && <button type="button" className="mg-u-link" onClick={onReset}>Hapus semua filter</button>}
            {hasHiddenMatches && (
                <span className="mg-u-sum-tip">
                    <Info aria-hidden="true" />{inactiveMatches} hasil lain berstatus nonaktif
                    <button type="button" className="mg-u-link" onClick={onShowInactive}>Tampilkan</button>
                </span>
            )}
        </div>
    );
}

import { CircleCheck, RefreshCw, UserPlus, UserSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResEmpty } from '@/components/resources/ResourceParts';
import { cn } from '@/lib/utils';
import type { User } from '@/types/admin.types';
import { UnifiedUserTable } from './UnifiedUserTable';
import { UserListError, UserListSkeleton } from './UserListStates';
import type { UserListFilters } from './user-views';

type TableProps = Omit<Parameters<typeof UnifiedUserTable>[0], 'users' | 'searchQuery'>;

interface UsersByRoleSectionProps extends TableProps {
    isLoading: boolean;
    isError: boolean;
    error: unknown;
    onRetry: () => void;
    users: User[];
    /** The filters the list was loaded with. */
    filters: UserListFilters;
    /** True while newer results are on their way and the old rows stay visible. */
    isStale: boolean;
    hasActiveFilters: boolean;
    /** Matches among deactivated accounts, which an empty search should point to. */
    inactiveMatches: number;
    onResetFilters: () => void;
    onShowInactive: () => void;
    onAddUser: () => void;
}

export function UsersByRoleSection({ isLoading, isError, error, onRetry, users, filters, isStale, hasActiveFilters, inactiveMatches, onResetFilters, onShowInactive, onAddUser, ...table }: UsersByRoleSectionProps) {
    if (isLoading) return <UserListSkeleton />;
    if (isError) return <UserListError message={(error as Error)?.message || 'Server tidak menjawab.'} onRetry={onRetry} />;
    return (
        <div className={cn('mg-u-wrap', isStale && 'is-stale')} aria-busy={isStale || undefined}>
            {users.length > 0
                ? <UnifiedUserTable users={users} searchQuery={filters.search} {...table} />
                : <EmptyList {...{ filters, hasActiveFilters, inactiveMatches, onResetFilters, onShowInactive, onAddUser }} />}
        </div>
    );
}

type EmptyListProps = Pick<UsersByRoleSectionProps, 'filters' | 'hasActiveFilters' | 'inactiveMatches' | 'onResetFilters' | 'onShowInactive' | 'onAddUser'>;

/** An empty result says where the person may be instead of ending the search. */
function EmptyList({ filters, hasActiveFilters, inactiveMatches, onResetFilters, onShowInactive, onAddUser }: EmptyListProps) {
    const { search, view, site, role } = filters;
    if (view === 'mismatch' && !search && site === 'ALL' && role === 'ALL') {
        return (
            <div role="status" className="res-table">
                <ResEmpty icon={CircleCheck} title="Semua preset sudah cocok" cta={<Button variant="soft" onClick={onResetFilters}>Lihat semua user</Button>}>
                    Tidak ada akun yang halaman terbukanya berbeda dari role-nya.
                </ResEmpty>
            </div>
        );
    }
    const isInactiveOnly = view !== 'inactive' && inactiveMatches > 0;
    return (
        <div role="status" className="res-table">
            <ResEmpty icon={UserSearch} title={search ? `“${search}” tidak ditemukan di sini` : 'Tidak ada user di tampilan ini'}
                cta={(
                    <span className="mg-u-dlg-foot is-center">
                        {isInactiveOnly && <Button variant="primary" onClick={onShowInactive}>Tampilkan yang nonaktif</Button>}
                        {hasActiveFilters && <Button variant="soft" onClick={onResetFilters}><RefreshCw aria-hidden="true" />Hapus pencarian dan filter</Button>}
                        {!isInactiveOnly && <Button variant="soft" onClick={onAddUser}><UserPlus aria-hidden="true" />Tambah user</Button>}
                    </span>
                )}>
                {isInactiveOnly
                    ? `Ada ${inactiveMatches} hasil yang akunnya nonaktif.`
                    : 'Cek ejaan nama, atau cari dengan NIK lengkap. User baru dari HRIS muncul setelah Sinkron SJATR.'}
            </ResEmpty>
        </div>
    );
}

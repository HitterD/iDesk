import { UserSearch, RefreshCw, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResEmpty } from '@/components/resources/ResourceParts';
import type { User } from '@/types/admin.types';
import { AgentTableSkeleton, ErrorState } from './AgentTableSkeletons';
import { UnifiedUserTable, type RowAccessControls } from './UnifiedUserTable';

interface UsersByRoleSectionProps {
    isLoading: boolean;
    isError: boolean;
    error: unknown;
    onRetry: () => void;
    filteredUsers: User[];
    /** The search the list was loaded with, used for highlighting. */
    searchQuery: string;
    /** True when any filter other than the default is set, so the empty state can offer a reset. */
    hasActiveFilters: boolean;
    selectedUserIds: ReadonlySet<string>;
    onResetFilters: () => void;
    onAddUser: () => void;
    onEdit: (user: User) => void;
    onDelete: (user: User) => void;
    onSetActive: (user: User, isActive: boolean) => void;
    onResetPassword: (user: User) => void;
    onToggleSelection: (userId: string) => void;
    onSelectAll: () => void;
    access?: RowAccessControls;
}

export function UsersByRoleSection({
    isLoading,
    isError,
    error,
    onRetry,
    filteredUsers,
    searchQuery,
    hasActiveFilters,
    selectedUserIds,
    onResetFilters,
    onAddUser,
    onEdit,
    onDelete,
    onSetActive,
    onResetPassword,
    onToggleSelection,
    onSelectAll,
    access,
}: UsersByRoleSectionProps) {
    if (isLoading) {
        return <AgentTableSkeleton />;
    }
    if (isError) {
        return (
            <ErrorState
                message={(error as Error)?.message || 'Daftar user gagal dimuat. Coba lagi.'}
                onRetry={onRetry}
            />
        );
    }
    if (filteredUsers.length === 0) {
        return (
            <div role="status" className="res-table">
                <ResEmpty icon={UserSearch} title="Tidak ada user"
                    cta={(
                        <>
                            {hasActiveFilters && <Button variant="soft" onClick={onResetFilters}><RefreshCw aria-hidden="true" />Reset pencarian dan filter</Button>}
                            <Button variant="primary" onClick={onAddUser} className="ml-2"><Plus aria-hidden="true" />Add User</Button>
                        </>
                    )}>
                    {searchQuery
                        ? `Tidak ada user dengan nama, email, atau NIK "${searchQuery}" pada filter ini.`
                        : 'Tidak ada user yang cocok dengan filter ini. Coba ubah Site, Role, atau Status.'}
                </ResEmpty>
            </div>
        );
    }

    return (
        <UnifiedUserTable
            users={filteredUsers}
            searchQuery={searchQuery}
            onEdit={onEdit}
            onDelete={onDelete}
            onSetActive={onSetActive}
            onResetPassword={onResetPassword}
            selectedIds={selectedUserIds}
            onToggleSelection={onToggleSelection}
            onSelectAll={onSelectAll}
            access={access}
        />
    );
}

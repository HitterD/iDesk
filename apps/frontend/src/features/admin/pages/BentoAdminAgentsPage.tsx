import React, { useState, useMemo, useEffect } from 'react';
import { shouldShowOnboarding } from '../components/OnboardingTutorial';
// C1+C2: Import extracted components to eliminate duplicates
import {
    AgentPaginationBar,
    KeyboardShortcutsHelpDialog,
    AgentStatsDashboard,
    AgentManagementHeader,
    AgentFiltersToolbar,
    UsersByRoleSection,
    AgentPerformancePanel,
    AgentManagementDialogs,
} from '../components/agent-management';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { SyncSjatrDialog, type HrisSyncSummary } from '../components/SyncSjatrDialog';
import { HrisAccountCheckDialog } from '../components/HrisAccountCheckDialog';
import { toast } from 'sonner';
import { Site, User, AgentStats, PaginatedResponse } from '@/types/admin.types';
import { useAuth } from '@/stores/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { usePermissionPresets } from '@/hooks/usePermissions';
import { MgTabs } from '@/components/management/MgmtParts';
import { type UserRoleKey } from '../components/agent-management/agent-types';
import { useAccessChange } from '../components/agent-management/useAccessChange';
import {
    AGENT_STATS_ROLES,
    PAGE_SIZE_OPTIONS,
    useAgentPageParams,
    type AgentPageTab,
} from '../components/agent-management/useAgentPageParams';
import { format as formatDate } from 'date-fns';

/** Wait this long after the last keystroke before searching. */
const SEARCH_DEBOUNCE_MS = 300;

const PAGE_TABS = [
    { value: 'pengguna', label: 'Pengguna' },
    { value: 'kinerja', label: 'Kinerja Agent' },
] as const;


export const BentoAdminAgentsPage: React.FC = () => {
    const queryClient = useQueryClient();
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isAddUserModalOpen, setIsAddUserModalOpen] = useState(false);
    const [isResetPasswordOpen, setIsResetPasswordOpen] = useState(false);
    const [selectedUser, setSelectedUser] = useState<User | null>(null);
    const [selectedAgentDetail, setSelectedAgentDetail] = useState<User | null>(null);

    // New state for enhanced features
    const [isEditUserOpen, setIsEditUserOpen] = useState(false);
    const [editingUser, setEditingUser] = useState<User | null>(null);
    const {
        tab, search: searchQuery, agentSearch, site: selectedSite, role: selectedRole, status: selectedStatus,
        page: currentPage, pageSize, viewMode, update: updateParams, resetListFilters,
    } = useAgentPageParams();
    // Site isolation: AGENT is locked to their own site
    const { user: authUser } = useAuth();
    const isAgentRole = ['AGENT', 'AGENT_OPERATIONAL_SUPPORT'].includes(authUser?.role || '');

    // Role and preset on the row: the endpoints accept admins only.
    const canChangeAccess = authUser?.role === 'ADMIN';
    const { data: presets = [] } = usePermissionPresets();
    const { savingIds, changeRole, changePreset } = useAccessChange();

    const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
    const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
    const [userToDelete, setUserToDelete] = useState<User | null>(null);
    const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
    const [isBulkRoleChangeOpen, setIsBulkRoleChangeOpen] = useState(false);
    const [isPresetManageOpen, setIsPresetManageOpen] = useState(false);
    const [isExportPreviewOpen, setIsExportPreviewOpen] = useState(false);
    const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
    const [isComparisonOpen, setIsComparisonOpen] = useState(false);
    const [isBulkSiteChangeOpen, setIsBulkSiteChangeOpen] = useState(false);
    const [isBulkPresetOpen, setIsBulkPresetOpen] = useState(false);
    const [isPdfExportOpen, setIsPdfExportOpen] = useState(false);
    const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
    const [syncSummary, setSyncSummary] = useState<HrisSyncSummary | null>(null);
    const [isAccountCheckOpen, setIsAccountCheckOpen] = useState(false);

    const syncSjatrMutation = useMutation({
        mutationFn: async () => {
            const response = await api.post<HrisSyncSummary>('/hris-sync/run');
            return response.data;
        },
        onSuccess: (data) => {
            setSyncSummary(data);
            queryClient.invalidateQueries({ queryKey: ['admin-agents'] });
            queryClient.invalidateQueries({ queryKey: ['users'] });
            toast.success(`Sinkronisasi selesai: ${data.created} user baru${data.updated > 0 ? `, ${data.updated} akun diaktifkan lagi` : ''}`);
        },
        onError: (error: any) => {
            toast.error(error.response?.data?.message || 'Gagal menyinkronkan data dari SJATR');
        },
    });

    const [showOnboarding, setShowOnboarding] = useState(() => shouldShowOnboarding());

    // P2-3: Stats card filter (click to filter by status)
    const [statsFilter, setStatsFilter] = useState<'all' | 'active' | 'resolved' | 'top'>('all');

    // E3: Sort config for performance table
    type SortKey = 'fullName' | 'openTickets' | 'inProgressTickets' | 'resolvedThisWeek' | 'resolvedThisMonth' | 'slaCompliance' | 'appraisalPoints' | 'activeWorkloadPoints';
    const [sortConfig, setSortConfig] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'resolvedThisMonth', dir: 'desc' });

    // E3: Handle column sort
    const handleSort = (key: SortKey) => {
        setSortConfig(prev => ({
            key,
            dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc'
        }));
    };

    const handleResetPassword = (user: User) => {
        setSelectedUser(user);
        setIsResetPasswordOpen(true);
    };

    // Search waits until typing pauses, so each keystroke does not hit the server.
    const debouncedSearch = useDebounce(searchQuery.trim(), SEARCH_DEBOUNCE_MS);
    const debouncedAgentSearch = useDebounce(agentSearch.trim(), SEARCH_DEBOUNCE_MS);
    const isUsersTab = tab === 'pengguna';

    // One key for the paginated list, shared by the query and every optimistic update.
    const usersQueryKey = ['users', currentPage, pageSize, selectedSite, debouncedSearch, selectedRole, selectedStatus];

    // Paginated users query with server-side filtering
    const { data: usersResponse, isLoading, isError, error, refetch } = useQuery<PaginatedResponse<User>>({
        queryKey: usersQueryKey,
        queryFn: async () => {
            const params = new URLSearchParams();
            params.set('page', currentPage.toString());
            params.set('limit', pageSize.toString());
            params.set('status', selectedStatus);
            if (selectedSite !== 'ALL') params.set('siteCode', selectedSite);
            if (debouncedSearch) params.set('search', debouncedSearch);
            if (selectedRole !== 'ALL') params.set('role', selectedRole);
            const res = await api.get(`/users?${params.toString()}`);
            return res.data;
        },
        enabled: isUsersTab,
        staleTime: 30_000,      // 30s — prevents unnecessary refetch on every mount
        refetchOnMount: 'always',
    });

    const users = usersResponse?.data || [];
    const paginationMeta = usersResponse?.meta;

    // Fetch sites from backend API
    const { data: sitesData = [] } = useQuery<Site[]>({
        queryKey: ['sites-active'],
        queryFn: async () => {
            const res = await api.get('/sites/active');
            return res.data;
        },
        staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    });

    // Build sites array with "All Sites" prepended (AGENT only sees their own site)
    const SITES = useMemo(() => [
        { code: 'ALL', name: 'All Sites', id: '' },
        ...sitesData.map(s => ({ ...s, code: s.code, name: s.name, id: s.id }))
    ], [sitesData]);

    // Lock AGENT to their site on mount / when sites load
    useEffect(() => {
        if (isAgentRole && authUser?.siteId && sitesData.length > 0) {
            const agentSite = sitesData.find(s => s.id === authUser.siteId);
            if (agentSite && agentSite.code !== selectedSite) {
                updateParams({ site: agentSite.code });
            }
        }
    }, [isAgentRole, authUser?.siteId, sitesData, selectedSite, updateParams]);

    // Fetch agent stats from backend API (pre-computed on server)
    const { data: agentStats = [] } = useQuery<AgentStats[]>({
        queryKey: ['agent-stats', selectedSite, debouncedAgentSearch],
        queryFn: async () => {
            const params = new URLSearchParams();
            if (selectedSite !== 'ALL') params.set('siteCode', selectedSite);
            if (debouncedAgentSearch) params.set('search', debouncedAgentSearch);
            const res = await api.get(`/users/agents/stats?${params.toString()}`);
            return res.data.agents || [];
        },
        enabled: !isUsersTab,
        staleTime: 30000,
    });

    // Full accounts of the agents, so cards can open Edit, Reset Password and the status switch.
    const { data: agentUsersResponse } = useQuery<PaginatedResponse<User>>({
        queryKey: ['users', 'agent-accounts', selectedSite],
        queryFn: async () => {
            const params = new URLSearchParams({ roles: AGENT_STATS_ROLES.join(','), status: 'all', limit: '200' });
            if (selectedSite !== 'ALL') params.set('siteCode', selectedSite);
            const res = await api.get(`/users?${params.toString()}`);
            return res.data;
        },
        enabled: !isUsersTab,
        staleTime: 30_000,
    });
    const agentUsers = agentUsersResponse?.data ?? [];

    // Users are already filtered by server, just use them directly
    const filteredUsers = users;

    // HIGH: Keyboard shortcuts (must be after filteredUsers is defined)
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
                return;
            }
            // A dialog owns the keyboard while it is open; page-level shortcuts must not fire behind it.
            if (document.querySelector('[aria-modal="true"]')) {
                return;
            }

            if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                setShowKeyboardHelp(true);
            }

            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'A') {
                e.preventDefault();
                const allIds = filteredUsers.map(u => u.id);
                setSelectedUserIds(new Set(allIds));
            }

            // Bulk delete needs a modifier: a bare Delete keypress is far too easy to hit
            // by accident while dozens of rows are selected.
            if ((e.ctrlKey || e.metaKey) && e.key === 'Delete' && selectedUserIds.size > 0) {
                e.preventDefault();
                setIsBulkDeleteOpen(true);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [filteredUsers, selectedUserIds]);

    // Filters write to the URL, which also sends the list back to page 1.
    const handleSiteChange = (newSite: string) => updateParams({ site: newSite });
    const hasActiveFilters = Boolean(searchQuery) || selectedRole !== 'ALL' || selectedStatus !== 'active'
        || (!isAgentRole && selectedSite !== 'ALL');

    // Dashboard stats - use agentStats directly
    const dashboardStats = useMemo(() => {
        const totalResolved = agentStats.reduce((sum, a) => sum + a.resolvedThisMonth, 0);
        const totalActive = agentStats.filter(a => a.inProgressTickets > 0).length;
        const topPerformer = [...agentStats].sort((a, b) => b.resolvedThisMonth - a.resolvedThisMonth)[0];

        return {
            totalAgents: agentStats.length,
            totalResolved,
            totalActive,
            topPerformer: topPerformer?.fullName || '-',
            topPerformerTickets: topPerformer?.resolvedThisMonth || 0,
        };
    }, [agentStats]);

    // Displayed agent stats with stats card filter + sorting
    const displayedAgentStats = useMemo(() => {
        let result = agentStats;

        if (statsFilter === 'active') result = result.filter(a => a.inProgressTickets > 0);
        if (statsFilter === 'resolved') result = result.filter(a => a.resolvedThisMonth > 0);
        if (statsFilter === 'top') {
            const sorted = [...result].sort((a, b) => b.resolvedThisMonth - a.resolvedThisMonth);
            return sorted.slice(0, 1);
        }

        return [...result].sort((a, b) => {
            const aVal = sortConfig.key === 'fullName'
                ? a.fullName.toLowerCase()
                : (a as any)[sortConfig.key] ?? 0;
            const bVal = sortConfig.key === 'fullName'
                ? b.fullName.toLowerCase()
                : (b as any)[sortConfig.key] ?? 0;

            if (sortConfig.key === 'fullName') {
                return sortConfig.dir === 'asc'
                    ? (aVal as string).localeCompare(bVal as string)
                    : (bVal as string).localeCompare(aVal as string);
            }
            return sortConfig.dir === 'asc'
                ? (aVal as number) - (bVal as number)
                : (bVal as number) - (aVal as number);
        });
    }, [agentStats, statsFilter, sortConfig]);

    // Site counts for tabs
    const siteCounts = useMemo(() => ({
        ALL: paginationMeta?.total ?? 0,
        ...(paginationMeta?.siteCounts ?? {}),
    }), [paginationMeta]);

    const deleteMutation = useMutation({
        mutationFn: async (userId: string) => {
            const res = await api.delete(`/users/${userId}`);
            return res.data;
        },
        onMutate: async (userId: string) => {
            // Cancel outgoing refetches
            await queryClient.cancelQueries({ queryKey: ['users'] });

            // Snapshot previous data
            const previousData = queryClient.getQueryData(usersQueryKey);

            // Optimistically update the cache
            queryClient.setQueryData(
                usersQueryKey,
                (old: any) => {
                    if (!old) return old;
                    return {
                        ...old,
                        data: old.data.filter((u: User) => u.id !== userId),
                        meta: { ...old.meta, total: old.meta.total - 1 },
                    };
                }
            );

            return { previousData };
        },
        onSuccess: (data) => {
            toast.success(data.message || 'Pengguna berhasil dihapus');
            queryClient.invalidateQueries({ queryKey: ['users'] });
            setIsConfirmDeleteOpen(false);
            setUserToDelete(null);
        },
        onError: (error: any, _userId, context) => {
            // Rollback on error
            if (context?.previousData) {
                queryClient.setQueryData(
                    usersQueryKey,
                    context.previousData
                );
            }
            toast.error(error.response?.data?.message || 'Gagal menghapus pengguna');
        },
    });

    const bulkDeleteMutation = useMutation({
        mutationFn: async (userIds: string[]) => {
            const res = await api.post('/users/bulk-delete', { userIds });
            return res.data;
        },
        onMutate: async (userIds: string[]) => {
            // Cancel outgoing refetches
            await queryClient.cancelQueries({ queryKey: ['users'] });

            // Snapshot previous data
            const previousData = queryClient.getQueryData(usersQueryKey);

            // Optimistically update the cache
            queryClient.setQueryData(
                usersQueryKey,
                (old: any) => {
                    if (!old) return old;
                    const idSet = new Set(userIds);
                    return {
                        ...old,
                        data: old.data.filter((u: User) => !idSet.has(u.id)),
                        meta: { ...old.meta, total: old.meta.total - userIds.length },
                    };
                }
            );

            return { previousData };
        },
        onSuccess: (data) => {
            toast.success(`${data.deleted} pengguna berhasil dihapus`);
            queryClient.invalidateQueries({ queryKey: ['users'] });
            setSelectedUserIds(new Set());
            setIsBulkDeleteOpen(false);
        },
        onError: (error: any, _userIds, context) => {
            // Rollback on error
            if (context?.previousData) {
                queryClient.setQueryData(
                    usersQueryKey,
                    context.previousData
                );
            }
            toast.error(error.response?.data?.message || 'Gagal menghapus pengguna');
        },
    });

    const handleDeleteUser = (user: User) => {
        setUserToDelete(user);
        setIsConfirmDeleteOpen(true);
    };

    const handleEditUser = (user: User) => {
        setEditingUser(user);
        setIsEditUserOpen(true);
    };

    const handleExportUsers = async (format: 'csv' | 'xlsx' = 'xlsx') => {
        try {
            const res = await api.get(`/users/export?format=${format}&site=${selectedSite}`, {
                responseType: format === 'xlsx' ? 'blob' : 'json'
            });

            if (format === 'xlsx') {
                const blob = new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `users_${selectedSite}_${formatDate(new Date(), 'yyyy-MM-dd')}.xlsx`;
                a.click();
                window.URL.revokeObjectURL(url);
            } else {
                const { data, filename } = res.data;
                const blob = new Blob([data], { type: 'text/csv' });
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename;
                a.click();
                window.URL.revokeObjectURL(url);
            }
            toast.success('Data pengguna berhasil diekspor');
        } catch (error) {
            toast.error('Gagal mengekspor pengguna');
        }
    };

    const toggleUserSelection = (userId: string) => {
        const newSet = new Set(selectedUserIds);
        if (newSet.has(userId)) {
            newSet.delete(userId);
        } else {
            newSet.add(userId);
        }
        setSelectedUserIds(newSet);
    };

    // U2: Toggle active/inactive mutation with optimistic update
    const toggleActiveMutation = useMutation({
        mutationFn: async ({ userId, isActive }: { userId: string; isActive: boolean }) => {
            await api.patch(`/users/${userId}`, { isActive });
            return { userId, isActive };
        },
        onMutate: async ({ userId, isActive }) => {
            // Cancel outgoing refetches
            await queryClient.cancelQueries({ queryKey: ['users'] });
            await queryClient.cancelQueries({ queryKey: ['agent-stats'] });

            // Snapshot the current paginated cache entry (must match the exact query key used in useQuery)
            const cacheKey = usersQueryKey;
            const previousUsers = queryClient.getQueryData(cacheKey);

            // Optimistic update on the correct paginated cache entry
            queryClient.setQueryData(cacheKey, (old: any) => {
                if (!old?.data) return old;
                return {
                    ...old,
                    data: old.data.map((u: User) =>
                        u.id === userId ? { ...u, isActive } : u
                    )
                };
            });

            return { previousUsers, cacheKey };
        },
        onError: (err, _variables, context) => {
            // Rollback on error using the same cache key
            if (context?.previousUsers) {
                queryClient.setQueryData(context.cacheKey, context.previousUsers);
            }
            toast.error('Gagal memperbarui status pengguna');
        },
        onSuccess: (data) => {
            toast.success(`User ${data.isActive ? 'activated' : 'deactivated'}`);
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: ['users'] });
            queryClient.invalidateQueries({ queryKey: ['agent-stats'] });
        },
    });

    // Bulk role change mutation — uses Promise.allSettled so partial failures are reported individually
    const bulkRoleChangeMutation = useMutation({
        mutationFn: async ({ userIds, role }: { userIds: string[]; role: UserRoleKey }) => {
            const results = await Promise.allSettled(
                userIds.map(id => api.patch(`/users/${id}/role`, { role }))
            );
            const succeeded = results.filter(r => r.status === 'fulfilled').length;
            const failed = results.filter(r => r.status === 'rejected').length;
            return { succeeded, failed, total: userIds.length, role };
        },
        onSuccess: (data) => {
            if (data.failed === 0) {
                toast.success(`${data.succeeded} pengguna diperbarui menjadi ${data.role}`);
            } else {
                toast.warning(`${data.succeeded} berhasil, ${data.failed} gagal — periksa izin akses`);
            }
            queryClient.invalidateQueries({ queryKey: ['users'] });
            setSelectedUserIds(new Set());
            setIsBulkRoleChangeOpen(false);
        },
        onError: (error: any) => {
            toast.error(error.response?.data?.message || 'Gagal memperbarui role');
        },
    });

    return (
        <div className="res-page mg-page mg-agents">
            {/* Header */}
            <AgentManagementHeader
                showAccountActions={isUsersTab}
                selectedCount={selectedUserIds.size}
                onBulkRoleChange={() => setIsBulkRoleChangeOpen(true)}
                onBulkSiteChange={() => setIsBulkSiteChangeOpen(true)}
                onBulkPreset={() => setIsBulkPresetOpen(true)}
                onCompare={() => setIsComparisonOpen(true)}
                onBulkDelete={() => setIsBulkDeleteOpen(true)}
                onExport={() => setIsExportPreviewOpen(true)}
                onImport={() => setIsImportModalOpen(true)}
                onSyncSjatr={() => {
                    setSyncSummary(null);
                    setIsSyncModalOpen(true);
                }}
                isSyncing={syncSjatrMutation.isPending}
                onCheckHrisAccounts={() => setIsAccountCheckOpen(true)}
                onManagePresets={() => setIsPresetManageOpen(true)}
                onAddUser={() => setIsAddUserModalOpen(true)}
            />

            <MgTabs<AgentPageTab>
                label="Bagian halaman"
                options={PAGE_TABS}
                value={tab}
                onChange={(next) => updateParams({ tab: next })}
            />

            {isUsersTab ? (
                <>
                    <AgentFiltersToolbar
                        searchId="agent-mgmt-user-search"
                        searchPlaceholder="Cari nama, email, atau NIK..."
                        searchQuery={searchQuery}
                        isSearchPending={searchQuery.trim() !== debouncedSearch}
                        onSearchChange={(value) => updateParams({ q: value })}
                        sites={SITES}
                        selectedSite={selectedSite}
                        isAgentRole={isAgentRole}
                        onSiteChange={handleSiteChange}
                        siteCounts={siteCounts}
                        role={{ selected: selectedRole, onChange: (role) => updateParams({ role }), meta: paginationMeta }}
                        status={{ selected: selectedStatus, onChange: (status) => updateParams({ status }) }}
                        bulk={{ selectedCount: selectedUserIds.size, onDelete: () => setIsBulkDeleteOpen(true) }}
                    />

                    <UsersByRoleSection
                        isLoading={isLoading}
                        isError={isError}
                        error={error}
                        onRetry={() => refetch()}
                        filteredUsers={filteredUsers}
                        searchQuery={debouncedSearch}
                        hasActiveFilters={hasActiveFilters}
                        selectedUserIds={selectedUserIds}
                        onResetFilters={resetListFilters}
                        onAddUser={() => setIsAddUserModalOpen(true)}
                        onEdit={handleEditUser}
                        onDelete={handleDeleteUser}
                        onResetPassword={handleResetPassword}
                        onToggleSelection={toggleUserSelection}
                        onSelectAll={() => {
                            const allIds = filteredUsers.map(u => u.id);
                            const allSelected = filteredUsers.every(u => selectedUserIds.has(u.id));
                            setSelectedUserIds(allSelected ? new Set() : new Set(allIds));
                        }}
                        access={canChangeAccess ? {
                            presets,
                            currentUserId: authUser?.id,
                            savingIds,
                            onChangeRole: changeRole,
                            onChangePreset: changePreset,
                            onManagePresets: () => setIsPresetManageOpen(true),
                        } : undefined}
                    />

                    {paginationMeta && (
                        <AgentPaginationBar
                            meta={paginationMeta}
                            pageSize={pageSize}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            onPageSizeChange={(size) => updateParams({ size: String(size) })}
                            onPrev={() => updateParams({ page: String(Math.max(1, currentPage - 1)) })}
                            onNext={() => updateParams({ page: String(currentPage + 1) })}
                        />
                    )}
                </>
            ) : (
                <>
                    <AgentStatsDashboard
                        dashboardStats={dashboardStats}
                        statsFilter={statsFilter}
                        onStatsFilterChange={setStatsFilter}
                    />

                    <AgentFiltersToolbar
                        searchId="agent-mgmt-agent-search"
                        searchPlaceholder="Cari nama atau email agent..."
                        searchQuery={agentSearch}
                        isSearchPending={agentSearch.trim() !== debouncedAgentSearch}
                        onSearchChange={(value) => updateParams({ aq: value })}
                        sites={SITES}
                        selectedSite={selectedSite}
                        isAgentRole={isAgentRole}
                        onSiteChange={handleSiteChange}
                        view={{ mode: viewMode, onChange: (view) => updateParams({ view }) }}
                    />

                    <AgentPerformancePanel
                        displayedAgentStats={displayedAgentStats}
                        filteredAgentStats={agentStats}
                        viewMode={viewMode}
                        statsFilter={statsFilter}
                        selectedSite={selectedSite}
                        selectedRole="ALL"
                        users={agentUsers}
                        selectedUserIds={selectedUserIds}
                        sortConfig={sortConfig}
                        onSort={handleSort}
                        onToggleSelection={toggleUserSelection}
                        onViewDetail={setSelectedAgentDetail}
                        onEditUser={handleEditUser}
                        onToggleActive={(vars) => toggleActiveMutation.mutate(vars)}
                        onResetPassword={(u) => { setSelectedUser(u); setIsResetPasswordOpen(true); }}
                    />
                </>
            )}

            <AgentManagementDialogs
                importOpen={isImportModalOpen}
                onImportClose={() => setIsImportModalOpen(false)}
                addUserOpen={isAddUserModalOpen}
                onAddUserClose={() => setIsAddUserModalOpen(false)}
                resetPasswordOpen={isResetPasswordOpen}
                onResetPasswordClose={() => {
                    setIsResetPasswordOpen(false);
                    setSelectedUser(null);
                }}
                selectedUser={selectedUser}
                editUserOpen={isEditUserOpen}
                onEditUserClose={() => {
                    setIsEditUserOpen(false);
                    setEditingUser(null);
                }}
                editingUser={editingUser}
                selectedAgentDetail={selectedAgentDetail}
                onAgentDetailClose={() => setSelectedAgentDetail(null)}
                agentStats={agentStats}
                confirmDeleteOpen={isConfirmDeleteOpen}
                onConfirmDeleteClose={() => {
                    setIsConfirmDeleteOpen(false);
                    setUserToDelete(null);
                }}
                onConfirmDelete={() => {
                    if (userToDelete && !deleteMutation.isPending) {
                        deleteMutation.mutate(userToDelete.id);
                    }
                }}
                userToDelete={userToDelete}
                isDeleting={deleteMutation.isPending}
                bulkDeleteOpen={isBulkDeleteOpen}
                onBulkDeleteClose={() => setIsBulkDeleteOpen(false)}
                onConfirmBulkDelete={() => bulkDeleteMutation.mutate(Array.from(selectedUserIds))}
                selectedCount={selectedUserIds.size}
                isBulkDeleting={bulkDeleteMutation.isPending}
                bulkRoleOpen={isBulkRoleChangeOpen}
                onBulkRoleClose={() => setIsBulkRoleChangeOpen(false)}
                onConfirmBulkRole={(role) => bulkRoleChangeMutation.mutate({
                    userIds: Array.from(selectedUserIds),
                    role
                })}
                isBulkRolePending={bulkRoleChangeMutation.isPending}
                presetManageOpen={isPresetManageOpen}
                onPresetManageClose={() => setIsPresetManageOpen(false)}
                exportPreviewOpen={isExportPreviewOpen}
                onExportPreviewClose={() => setIsExportPreviewOpen(false)}
                selectedSite={selectedSite}
                selectedRole={selectedRole}
                comparisonOpen={isComparisonOpen}
                onComparisonClose={() => setIsComparisonOpen(false)}
                comparisonAgents={Array.from(selectedUserIds).slice(0, 2).map(id => {
                    const user = users.find(u => u.id === id);
                    const stats = agentStats?.find((s: any) => s.id === id);
                    return {
                        id: id,
                        fullName: user?.fullName || '',
                        email: user?.email || '',
                        role: user?.role || 'USER',
                        site: user?.site,
                        openTickets: stats?.openTickets || 0,
                        inProgressTickets: stats?.inProgressTickets || 0,
                        resolvedThisWeek: stats?.resolvedThisWeek || 0,
                        resolvedThisMonth: stats?.resolvedThisMonth || 0,
                        resolvedTotal: stats?.resolvedTotal || 0,
                        slaCompliance: stats?.slaCompliance || 100
                    };
                })}
                bulkSiteOpen={isBulkSiteChangeOpen}
                onBulkSiteClose={() => setIsBulkSiteChangeOpen(false)}
                bulkPresetOpen={isBulkPresetOpen}
                onBulkPresetClose={() => setIsBulkPresetOpen(false)}
                selectedUsers={users
                    .filter(u => selectedUserIds.has(u.id))
                    .map(u => ({ id: u.id, fullName: u.fullName, role: u.role }))}
                selectedUserIds={selectedUserIds}
                pdfExportOpen={isPdfExportOpen}
                onPdfExportClose={() => setIsPdfExportOpen(false)}
                totalUsers={users.length}
                showOnboarding={showOnboarding}
                onOnboardingComplete={() => setShowOnboarding(false)}
            />

            {/* SJATR HRIS Sync Dialog */}
            <SyncSjatrDialog
                isOpen={isSyncModalOpen}
                onClose={() => setIsSyncModalOpen(false)}
                onConfirmSync={() => syncSjatrMutation.mutate()}
                isLoading={syncSjatrMutation.isPending}
                summary={syncSummary}
            />

            <HrisAccountCheckDialog isOpen={isAccountCheckOpen} onClose={() => setIsAccountCheckOpen(false)} />

            {/* Keyboard Shortcuts Help */}
            <KeyboardShortcutsHelpDialog open={showKeyboardHelp} onClose={() => setShowKeyboardHelp(false)} />
        </div>
    );
};

export default BentoAdminAgentsPage;

import React, { useState, useMemo, useEffect } from 'react';
import { shouldShowOnboarding } from '../components/OnboardingTutorial';
// C1+C2: Import extracted components to eliminate duplicates
import {
    QuickViews,
    UserFilterSheet,
    UserListPager,
    UserListSummary,
    KeyboardShortcutsHelpDialog,
    AgentStatsDashboard,
    AgentManagementHeader,
    AgentFiltersToolbar,
    UsersByRoleSection,
    AgentPerformancePanel,
    AgentManagementDialogs,
} from '../components/agent-management';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { SyncSjatrDialog, type HrisSyncSummary } from '../components/SyncSjatrDialog';
import { HrisAccountCheckDialog } from '../components/HrisAccountCheckDialog';
import { toast } from 'sonner';
import { Site, User, AgentStats, PaginatedResponse } from '@/types/admin.types';
import { useAuth } from '@/stores/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { usePermissionPresets } from '@/hooks/usePermissions';
import { MgTabs } from '@/components/management/MgmtParts';
import { AgentCompareBar } from '../components/agent-management/AgentCompareBar';
import { UserBulkActions, type BulkDialog } from '../components/agent-management/UserBulkActions';
import { useBulkActions } from '../components/agent-management/useBulkActions';
import { useUserSelection } from '../components/agent-management/useUserSelection';
import { useAccessChange } from '../components/agent-management/useAccessChange';
import {
    AGENT_STATS_ROLES,
    PAGE_SIZE_OPTIONS,
    useAgentPageParams,
    type AgentPageTab,
} from '../components/agent-management/useAgentPageParams';
import { FIRST_DIRECTION, USER_VIEWS, userFilterParams, type UserListFilters, type UserSortKey } from '../components/agent-management/user-views';
import type { ExportTarget } from '../components/ExportUsersDialog';

/** Wait this long after the last keystroke before searching. */
const SEARCH_DEBOUNCE_MS = 300;

/** One empty list while loading: the selection compares lists by identity. */
const NO_USERS: User[] = [];

/** Box that `/` jumps to, per tab. */
const SEARCH_ID: Record<AgentPageTab, string> = { pengguna: 'agent-mgmt-user-search', kinerja: 'agent-mgmt-agent-search' };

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
        tab, search: searchQuery, agentSearch, site: selectedSite, role: selectedRole, group: selectedView, sort, sortDirection,
        page: currentPage, pageSize, viewMode, update: updateParams, resetListFilters,
    } = useAgentPageParams();
    // Site isolation: AGENT is locked to their own site
    const { user: authUser } = useAuth();
    const isAgentRole = ['AGENT', 'AGENT_OPERATIONAL_SUPPORT'].includes(authUser?.role || '');

    // Role and preset on the row: the endpoints accept admins only.
    const canChangeAccess = authUser?.role === 'ADMIN';
    const { data: presets = [] } = usePermissionPresets();
    const { savingIds, changeRole, changePreset } = useAccessChange();

    const { run: runBulk, isSaving: isBulkSaving } = useBulkActions();
    const [bulkDialog, setBulkDialog] = useState<BulkDialog | null>(null);
    /** Agents checked on the Kinerja Agent tab, kept apart from the users checked for a bulk change. */
    const [comparedIds, setComparedIds] = useState<Set<string>>(new Set());
    const [isPresetManageOpen, setIsPresetManageOpen] = useState(false);
    const [exportTarget, setExportTarget] = useState<ExportTarget | null>(null);
    const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
    const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
    const [isComparisonOpen, setIsComparisonOpen] = useState(false);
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
    const handleAgentSort = (key: SortKey) => {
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

    const listFilters: UserListFilters = { search: debouncedSearch, site: selectedSite, role: selectedRole, view: selectedView };

    // Paginated users query with server-side filtering. The old rows stay while new ones load.
    const { data: usersResponse, isLoading, isError, error, refetch, isPlaceholderData } = useQuery<PaginatedResponse<User>>({
        queryKey: ['users', currentPage, pageSize, listFilters, sort, sortDirection],
        queryFn: async () => {
            const params = new URLSearchParams({
                page: String(currentPage),
                limit: String(pageSize),
                sortBy: sort,
                sortOrder: sortDirection,
                withSegmentCounts: 'true',
                ...userFilterParams(listFilters, 'siteCode'),
            });
            const res = await api.get(`/users?${params.toString()}`);
            return res.data;
        },
        enabled: isUsersTab,
        placeholderData: keepPreviousData,
        staleTime: 30_000,      // 30s — prevents unnecessary refetch on every mount
        refetchOnMount: 'always',
    });

    const users = usersResponse?.data ?? NO_USERS;
    const selection = useUserSelection(users);
    const paginationMeta = usersResponse?.meta;
    const segmentCounts = paginationMeta?.segmentCounts;
    const total = paginationMeta?.total ?? 0;

    // The last page can disappear under an open list, for example after its users were deactivated.
    const lastPage = Math.max(1, paginationMeta?.totalPages ?? 1);
    const isPastLastPage = !isPlaceholderData && paginationMeta !== undefined && currentPage > lastPage;
    useEffect(() => {
        if (isPastLastPage) updateParams({ page: lastPage });
    }, [isPastLastPage, lastPage, updateParams]);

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

    // Keyboard shortcuts. None of them selects or deletes users: those need to be seen first.
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) {
                return;
            }
            // A dialog owns the keyboard while it is open; page-level shortcuts must not fire behind it.
            if (document.querySelector('[aria-modal="true"]')) {
                return;
            }

            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === '?') {
                e.preventDefault();
                setShowKeyboardHelp(true);
            }
            if (e.key === '/') {
                e.preventDefault();
                document.getElementById(SEARCH_ID[tab])?.focus();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [tab]);

    // Filters write to the URL, which also sends the list back to page 1.
    const handleSiteChange = (newSite: string) => updateParams({ site: newSite });
    const isSiteFiltered = !isAgentRole && selectedSite !== 'ALL';
    const menuFilterCount = Number(isSiteFiltered) + Number(selectedRole !== 'ALL');
    const hasActiveFilters = Boolean(searchQuery) || menuFilterCount > 0 || selectedView !== 'active';
    const handleSort = (key: UserSortKey) => updateParams({
        sort: key,
        dir: key !== sort ? FIRST_DIRECTION[key] : sortDirection === 'ASC' ? 'DESC' : 'ASC',
    });
    const inactiveMatches = segmentCounts?.[USER_VIEWS.inactive.countKey] ?? 0;
    const showInactive = () => updateParams({ group: 'inactive' });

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

    // "Semua" has no count while one site is picked: the server then counts that site only.
    const siteCounts = useMemo(() => ({
        ...(selectedSite === 'ALL' && { ALL: paginationMeta?.total ?? 0 }),
        ...(paginationMeta?.siteCounts ?? {}),
    }), [paginationMeta, selectedSite]);

    const handleDeleteUser = (user: User) => setBulkDialog({ kind: 'action', action: 'delete', users: [user], isSelection: false });
    const handleSetActive = (user: User, isActive: boolean) => void runBulk({ action: isActive ? 'activate' : 'deactivate' }, [user]);

    const handleEditUser = (user: User) => {
        setEditingUser(user);
        setIsEditUserOpen(true);
    };

    const toggleCompared = (agentId: string) => setComparedIds((prev) => (prev.has(agentId)
        ? new Set([...prev].filter((id) => id !== agentId))
        : new Set(prev).add(agentId)));

    return (
        <div className="res-page mg-page mg-agents">
            {/* Header */}
            <AgentManagementHeader
                showAccountActions={isUsersTab}
                onExport={() => setExportTarget({ kind: 'list', filters: listFilters, total })}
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
                        searchId={SEARCH_ID.pengguna}
                        searchPlaceholder="Cari nama, email, atau NIK"
                        searchQuery={searchQuery}
                        isSearchPending={searchQuery.trim() !== debouncedSearch}
                        onSearchChange={(value) => updateParams({ q: value })}
                        sites={SITES}
                        selectedSite={selectedSite}
                        isAgentRole={isAgentRole}
                        onSiteChange={handleSiteChange}
                        siteCounts={siteCounts}
                        role={{ selected: selectedRole, onChange: (role) => updateParams({ role }), meta: paginationMeta }}
                        sheet={{ activeCount: menuFilterCount, onOpen: () => setIsFilterSheetOpen(true) }}
                    />

                    <QuickViews value={selectedView} counts={segmentCounts} onChange={(group) => updateParams({ group })} />

                    {paginationMeta && (
                        <UserListSummary total={total} filters={listFilters} inactiveMatches={inactiveMatches} hasFilters={hasActiveFilters}
                            onReset={resetListFilters} onShowInactive={showInactive} />
                    )}

                    <UsersByRoleSection
                        isLoading={isLoading}
                        isError={isError}
                        error={error}
                        onRetry={() => refetch()}
                        users={users}
                        filters={listFilters}
                        isStale={isPlaceholderData}
                        hasActiveFilters={hasActiveFilters}
                        inactiveMatches={inactiveMatches}
                        onResetFilters={resetListFilters}
                        onShowInactive={showInactive}
                        onAddUser={() => setIsAddUserModalOpen(true)}
                        onEdit={handleEditUser}
                        onDelete={handleDeleteUser}
                        onSetActive={handleSetActive}
                        onResetPassword={handleResetPassword}
                        selectedIds={selection.ids}
                        onToggleSelection={selection.toggle}
                        onSelectAll={selection.toggleVisible}
                        sort={sort}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        access={canChangeAccess ? {
                            presets,
                            currentUserId: authUser?.id,
                            savingIds,
                            onChangeRole: changeRole,
                            onChangePreset: changePreset,
                            onManagePresets: () => setIsPresetManageOpen(true),
                        } : undefined}
                        foot={paginationMeta && (
                            <UserListPager
                                meta={paginationMeta}
                                pageSize={pageSize}
                                pageSizeOptions={PAGE_SIZE_OPTIONS}
                                onPageSizeChange={(size) => updateParams({ size })}
                                onPageChange={(page) => updateParams({ page })}
                            />
                        )}
                    />

                    <div className="mg-u-dock">
                        {canChangeAccess && (
                            <UserBulkActions
                                selection={selection}
                                visibleUsers={users}
                                currentUserId={authUser?.id}
                                presets={presets}
                                sites={sitesData}
                                dialog={bulkDialog}
                                onDialogChange={setBulkDialog}
                                isSaving={isBulkSaving}
                                onExport={(selected) => setExportTarget({ kind: 'selected', users: selected })}
                                onRun={runBulk}
                            />
                        )}
                    </div>

                    <UserFilterSheet
                        open={isFilterSheetOpen}
                        onClose={() => setIsFilterSheetOpen(false)}
                        sites={SITES}
                        site={selectedSite}
                        isSiteLocked={isAgentRole}
                        role={selectedRole}
                        sort={sort}
                        sortDirection={sortDirection}
                        total={total}
                        onChange={updateParams}
                        onReset={resetListFilters}
                    />
                </>
            ) : (
                <>
                    <AgentStatsDashboard
                        dashboardStats={dashboardStats}
                        statsFilter={statsFilter}
                        onStatsFilterChange={setStatsFilter}
                    />

                    <AgentFiltersToolbar
                        searchId={SEARCH_ID.kinerja}
                        searchPlaceholder="Cari nama atau email agent"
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
                        selectedUserIds={comparedIds}
                        sortConfig={sortConfig}
                        onSort={handleAgentSort}
                        onToggleSelection={toggleCompared}
                        onViewDetail={setSelectedAgentDetail}
                        onEditUser={handleEditUser}
                        onToggleActive={({ userId, isActive }) => {
                            const agent = agentUsers.find((u) => u.id === userId);
                            if (agent) handleSetActive(agent, isActive);
                        }}
                        onResetPassword={(u) => { setSelectedUser(u); setIsResetPasswordOpen(true); }}
                    />
                    <div className="mg-u-dock">
                        <AgentCompareBar count={comparedIds.size} onCompare={() => setIsComparisonOpen(true)} onClear={() => setComparedIds(new Set())} />
                    </div>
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
                presetManageOpen={isPresetManageOpen}
                onPresetManageClose={() => setIsPresetManageOpen(false)}
                exportTarget={exportTarget}
                onExportClose={() => setExportTarget(null)}
                selectedSite={selectedSite}
                comparisonOpen={isComparisonOpen}
                onComparisonClose={() => setIsComparisonOpen(false)}
                comparisonAgents={agentStats.filter((agent) => comparedIds.has(agent.id))}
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

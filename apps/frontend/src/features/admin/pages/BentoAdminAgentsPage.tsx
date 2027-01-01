import React, { useState, useMemo, useEffect } from 'react';
import { shouldShowOnboarding } from '../components/OnboardingTutorial';
// C1+C2: Import extracted components to eliminate duplicates
import {
    QuickViews,
    UserFilterSheet,
    UserListPager,
    UserPanel,
    UserListSummary,
    AgentManagementHeader,
    AgentFiltersToolbar,
    UsersByRoleSection,
    AgentPerformanceTab,
    AgentManagementDialogs,
} from '../components/agent-management';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { SyncSjatrDialog, type HrisSyncSummary } from '../components/SyncSjatrDialog';
import { HrisAccountCheckDialog } from '../components/HrisAccountCheckDialog';
import { toast } from 'sonner';
import { Site, User, PaginatedResponse } from '@/types/admin.types';
import { useAuth } from '@/stores/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { usePermissionPresets } from '@/hooks/usePermissions';
import { MgTabs } from '@/components/management/MgmtParts';
import { UserBulkActions, type BulkDialog } from '../components/agent-management/UserBulkActions';
import { useBulkActions } from '../components/agent-management/useBulkActions';
import { useUserSelection } from '../components/agent-management/useUserSelection';
import { useAccessChange } from '../components/agent-management/useAccessChange';
import { useUserPanel } from '../components/agent-management/useUserPanel';
import type { RowAccessControls } from '../components/agent-management/UnifiedUserTable';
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

    const {
        tab, search: searchQuery, agentSearch, site: selectedSite, role: selectedRole, group: selectedView, sort, sortDirection,
        page: currentPage, pageSize, update: updateParams, resetListFilters,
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
    const [isPresetManageOpen, setIsPresetManageOpen] = useState(false);
    const [exportTarget, setExportTarget] = useState<ExportTarget | null>(null);
    const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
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

    const handleResetPassword = (user: User) => {
        setSelectedUser(user);
        setIsResetPasswordOpen(true);
    };

    // Search waits until typing pauses, so each keystroke does not hit the server.
    const debouncedSearch = useDebounce(searchQuery.trim(), SEARCH_DEBOUNCE_MS);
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

    // Full accounts of the agents, so their details can open the account panel.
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
    const agentUsers = agentUsersResponse?.data ?? NO_USERS;
    const panel = useUserPanel(isUsersTab ? users : agentUsers);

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

    // "Semua" has no count while one site is picked: the server then counts that site only.
    const siteCounts = useMemo(() => ({
        ...(selectedSite === 'ALL' && { ALL: paginationMeta?.total ?? 0 }),
        ...(paginationMeta?.siteCounts ?? {}),
    }), [paginationMeta, selectedSite]);

    const handleDeleteUser = (user: User) => setBulkDialog({ kind: 'action', action: 'delete', users: [user], isSelection: false });
    const handleSetActive = (user: User, isActive: boolean) => void runBulk({ action: isActive ? 'activate' : 'deactivate' }, [user]);

    const handleEditUser = (user: User) => panel.open(user, true);
    /** A dialog opened from the panel takes its place, so there is one thing to close. */
    const fromPanel = <T,>(action: (value: T) => void) => (value: T) => {
        if (panel.close()) action(value);
    };
    const accessControls: RowAccessControls | undefined = canChangeAccess ? {
        presets,
        currentUserId: authUser?.id,
        savingIds,
        onChangeRole: changeRole,
        onChangePreset: changePreset,
        onManagePresets: () => setIsPresetManageOpen(true),
    } : undefined;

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
                onChange={(next) => { if (panel.close()) updateParams({ tab: next }); }}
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
                        onOpen={panel.open}
                        openId={panel.user?.id}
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
                        access={accessControls}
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
                <AgentPerformanceTab
                    searchId={SEARCH_ID.kinerja}
                    search={agentSearch}
                    onSearchChange={(value) => updateParams({ aq: value })}
                    sites={SITES}
                    site={selectedSite}
                    isSiteLocked={isAgentRole}
                    onSiteChange={handleSiteChange}
                    onResetFilters={() => updateParams({ aq: '', ...(!isAgentRole && { site: 'ALL' }) })}
                    onOpenAccount={(agentId) => {
                        const agent = agentUsers.find((user) => user.id === agentId);
                        if (agent) panel.open(agent);
                    }}
                />
            )}

            {panel.user && (
                <UserPanel
                    user={panel.user}
                    isEditing={panel.isEditing}
                    onEditingChange={panel.setEditing}
                    onHasChanges={panel.onHasChanges}
                    onSaved={panel.showSaved}
                    onClose={panel.close}
                    sites={sitesData}
                    onResetPassword={fromPanel(handleResetPassword)}
                    onSetActive={handleSetActive}
                    // The delete dialog lives with the user list.
                    onDelete={isUsersTab ? fromPanel(handleDeleteUser) : undefined}
                    access={accessControls && { ...accessControls, onManagePresets: () => fromPanel(setIsPresetManageOpen)(true) }}
                />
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
                presetManageOpen={isPresetManageOpen}
                onPresetManageClose={() => setIsPresetManageOpen(false)}
                exportTarget={exportTarget}
                onExportClose={() => setExportTarget(null)}
                selectedSite={selectedSite}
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
        </div>
    );
};

export default BentoAdminAgentsPage;

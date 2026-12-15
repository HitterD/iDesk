import React, { useState, useMemo, useDeferredValue, useEffect, useRef } from 'react';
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
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import * as Collapsible from '@radix-ui/react-collapsible';
import { Ticket } from '@/types/ticket.types';
import { Site, User, AgentStats, PaginatedResponse } from '@/types/admin.types';
import { usePermissionPresets } from '@/hooks/usePermissions';
import { useAuth } from '@/stores/useAuth';

import { PresetDropdown } from '../components/agent-management/PresetDropdown';
import {
    SITE_COLORS,
    ROLE_CONFIG,
    ROLE_ORDER,
    getAvatarColor,
    type PermissionPreset,
    type UserRoleKey,
} from '../components/agent-management/agent-types';
import { format as formatDate } from 'date-fns';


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
    const [searchQuery, setSearchQuery] = useState('');
    // Site isolation: AGENT is locked to their own site
    const { user: authUser } = useAuth();
    const isAgentRole = ['AGENT', 'AGENT_OPERATIONAL_SUPPORT'].includes(authUser?.role || '');

    const [selectedSite, setSelectedSite] = useState('ALL');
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

    const syncSjatrMutation = useMutation({
        mutationFn: async () => {
            const response = await api.post<HrisSyncSummary>('/hris-sync/run');
            return response.data;
        },
        onSuccess: (data) => {
            setSyncSummary(data);
            queryClient.invalidateQueries({ queryKey: ['admin-agents'] });
            queryClient.invalidateQueries({ queryKey: ['users'] });
            toast.success(`Sinkronisasi selesai: ${data.created} user baru ditambahkan`);
        },
        onError: (error: any) => {
            toast.error(error.response?.data?.message || 'Gagal menyinkronkan data dari SJATR');
        },
    });

    const [showOnboarding, setShowOnboarding] = useState(() => shouldShowOnboarding());
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(50); // P1-2: Configurable page size
    const PAGE_SIZE_OPTIONS = [20, 50, 100]; // P1-2: Page size options

    // P1-4: View mode toggle (grid vs table)
    const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

    // P2-2: Role filter
    const [selectedRole, setSelectedRole] = useState<'ALL' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'USER' | 'AGENT_ORACLE' | 'AGENT_WEB_DEV' | 'AGENT_MOBILE_DEV' | 'AGENT_ADMIN' | 'AGENT_OPERATIONAL_SUPPORT' | 'HC_ADMIN' | 'PROCUREMENT_ADMIN'>('ALL');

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

    // M1: Unified view toggle - 'unified' shows all users in single table, 'collapsed' shows by role
    const [displayMode, setDisplayMode] = useState<'unified' | 'collapsed'>('unified');

    const handleResetPassword = (user: User) => {
        setSelectedUser(user);
        setIsResetPasswordOpen(true);
    };

    // Debounced search using useDeferredValue (must be defined before query that uses it)
    const deferredSearchQuery = useDeferredValue(searchQuery);

    // Paginated users query with server-side filtering
    // PaginatedResponse interface is defined at module scope (above PresetDropdown)
    const { data: usersResponse, isLoading, isError, error, refetch } = useQuery<PaginatedResponse<User>>({
        queryKey: ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole],
        queryFn: async () => {
            const params = new URLSearchParams();
            params.set('page', currentPage.toString());
            params.set('limit', pageSize.toString());
            if (selectedSite !== 'ALL') params.set('siteCode', selectedSite);
            if (deferredSearchQuery) params.set('search', deferredSearchQuery);
            if (selectedRole !== 'ALL') params.set('role', selectedRole);
            const res = await api.get(`/users?${params.toString()}`);
            return res.data;
        },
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

    // Lock AGENT to their site tab on mount / when sites load
    useEffect(() => {
        if (isAgentRole && authUser?.siteId && sitesData.length > 0) {
            const agentSite = sitesData.find(s => s.id === authUser.siteId);
            if (agentSite) {
                setSelectedSite(agentSite.code);
            }
        }
    }, [isAgentRole, authUser?.siteId, sitesData]);

    // Fetch agent stats from backend API (pre-computed on server)
    const { data: agentStats = [] } = useQuery<AgentStats[]>({
        queryKey: ['agent-stats', selectedSite, deferredSearchQuery, selectedRole],
        queryFn: async () => {
            const params = new URLSearchParams();
            if (selectedSite !== 'ALL') params.set('siteCode', selectedSite);
            if (deferredSearchQuery) params.set('search', deferredSearchQuery);
            if (selectedRole !== 'ALL') params.set('role', selectedRole);
            const res = await api.get(`/users/agents/stats?${params.toString()}`);
            return res.data.agents || [];
        },
        staleTime: 30000,
    });

    // Users are already filtered by server, just use them directly
    const filteredUsers = users;

    // Fetch permission presets for inline preset column
    const { data: presets = [] } = usePermissionPresets();

    // Track which user is currently having preset applied (for loading state)
    const [applyingPresetUserId, setApplyingPresetUserId] = useState<string | null>(null);

    // Mutation: apply preset directly from table row.
    // An empty presetId means "remove preset" — a different endpoint, since
    // POST .../preset/ (no id) does not match the apply route.
    const tableApplyPresetMutation = useMutation({
        mutationFn: async ({ userId, presetId }: { userId: string; presetId: string; presetName: string }) => {
            const res = presetId
                ? await api.post(`/permissions/users/${userId}/preset/${presetId}`)
                : await api.delete(`/permissions/users/${userId}/preset`);
            return res.data;
        },
        onMutate: ({ userId, presetId, presetName }) => {
            setApplyingPresetUserId(userId);
            const usersQueryKey = ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole];
            const previousData = queryClient.getQueryData(usersQueryKey);
            // Optimistic update: update user in query cache immediately
            queryClient.setQueryData(usersQueryKey, (old: any) => {
                if (!old) return old;
                return {
                    ...old,
                    data: old.data.map((u: User) =>
                        u.id === userId
                            ? { ...u, appliedPresetId: presetId || null, appliedPresetName: presetName || null }
                            : u
                    ),
                };
            });
            return { previousData, usersQueryKey };
        },
        onSuccess: (_, { presetName }) => {
            toast.success(presetName ? `Preset "${presetName}" applied` : 'Preset removed');
            queryClient.invalidateQueries({ queryKey: ['users'] });
            queryClient.invalidateQueries({ queryKey: ['my-permissions'] });
        },
        onError: (error: any, _vars, context) => {
            // Roll the row back so the badge does not keep showing a preset that was never applied.
            if (context?.previousData !== undefined) {
                queryClient.setQueryData(context.usersQueryKey, context.previousData);
            }
            toast.error(error.response?.data?.message || 'Gagal menerapkan preset');
            queryClient.invalidateQueries({ queryKey: ['users'] });
        },
        onSettled: () => {
            setApplyingPresetUserId(null);
        },
    });

    // Mutation: apply preset to all checked users at once (bulk-apply endpoint)
    const bulkRowApplyPresetMutation = useMutation({
        mutationFn: async ({ userIds, presetId }: { userIds: string[]; presetId: string; presetName: string }) => {
            const res = await api.post('/permissions/bulk-apply', { userIds, presetId });
            return res.data;
        },
        onMutate: ({ userIds }) => {
            setApplyingPresetUserId(userIds[0]);
        },
        onSuccess: (data, { presetName }) => {
            toast.success(`Preset "${presetName}" diterapkan ke ${data.updated} pengguna`);
            queryClient.invalidateQueries({ queryKey: ['users'] });
            queryClient.invalidateQueries({ queryKey: ['my-permissions'] });
        },
        onError: (error: any) => {
            toast.error(error.response?.data?.message || 'Gagal menerapkan preset');
            queryClient.invalidateQueries({ queryKey: ['users'] });
        },
        onSettled: () => {
            setApplyingPresetUserId(null);
        },
    });

    // Checking multiple rows, then picking a preset on any checked row applies it to all checked rows.
    const handleApplyPreset = (userId: string, presetId: string, presetName: string) => {
        if (presetId && selectedUserIds.size > 1 && selectedUserIds.has(userId)) {
            bulkRowApplyPresetMutation.mutate({ userIds: Array.from(selectedUserIds), presetId, presetName });
            return;
        }
        tableApplyPresetMutation.mutate({ userId, presetId, presetName });
    };

    // Track which user is currently having role updated via dropdown
    const [applyingRoleUserId, setApplyingRoleUserId] = useState<string | null>(null);

    const tableChangeRoleMutation = useMutation({
        mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
            const res = await api.patch(`/users/${userId}/role`, { role });
            return res.data;
        },
        onMutate: ({ userId }) => {
            setApplyingRoleUserId(userId);
        },
        onSuccess: (data) => {
            toast.success(`Role diperbarui menjadi ${data.role || 'role baru'}`);
            queryClient.invalidateQueries({ queryKey: ['users'] });
            queryClient.invalidateQueries({ queryKey: ['agent-stats'] });
        },
        onError: (error: any) => {
            toast.error(error.response?.data?.message || 'Gagal memperbarui role');
            queryClient.invalidateQueries({ queryKey: ['users'] });
        },
        onSettled: () => {
            setApplyingRoleUserId(null);
        },
    });

    const handleApplyRole = (userId: string, role: string) => {
        if (role && selectedUserIds.size > 1 && selectedUserIds.has(userId)) {
            bulkRoleChangeMutation.mutate({ userIds: Array.from(selectedUserIds), role: role as UserRoleKey });
            return;
        }
        tableChangeRoleMutation.mutate({ userId, role });
    };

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

    // Reset to page 1 when filters change
    const handleSiteChange = (newSite: string) => {
        setSelectedSite(newSite);
        setCurrentPage(1);
    };

    // Group users by role. One bucket per role — lumping AGENT_ADMIN/ORACLE/OPERATIONAL_SUPPORT
    // under "Agents" hid which specialised role a user actually held.
    const usersByRole = useMemo(() => {
        const groups = Object.fromEntries(ROLE_ORDER.map(role => [role, [] as User[]])) as Record<UserRoleKey, User[]>;
        for (const user of filteredUsers) {
            groups[user.role as UserRoleKey]?.push(user);
        }
        return groups;
    }, [filteredUsers]);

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
            const previousData = queryClient.getQueryData(['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole]);

            // Optimistically update the cache
            queryClient.setQueryData(
                ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole],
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
                    ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole],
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
            const previousData = queryClient.getQueryData(['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole]);

            // Optimistically update the cache
            queryClient.setQueryData(
                ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole],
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
                    ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole],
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
            const cacheKey = ['users', currentPage, pageSize, selectedSite, deferredSearchQuery, selectedRole];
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
                onManagePresets={() => setIsPresetManageOpen(true)}
                onAddUser={() => setIsAddUserModalOpen(true)}
            />

            {/* Stats Dashboard */}
            <AgentStatsDashboard
                dashboardStats={dashboardStats}
                statsFilter={statsFilter}
                onStatsFilterChange={setStatsFilter}
            />

            {/* Unified Filters Toolbar */}
            <AgentFiltersToolbar
                searchQuery={searchQuery}
                deferredSearchQuery={deferredSearchQuery}
                onSearchChange={setSearchQuery}
                selectedCount={selectedUserIds.size}
                onBulkDelete={() => setIsBulkDeleteOpen(true)}
                sites={SITES}
                selectedSite={selectedSite}
                isAgentRole={isAgentRole}
                onSiteChange={handleSiteChange}
                siteCounts={siteCounts}
                selectedRole={selectedRole}
                onRoleChange={(role) => { setSelectedRole(role); setCurrentPage(1); }}
                paginationMeta={paginationMeta}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
            />

            {/* P1-1 + P3-1: Agent Performance - Conditional Grid/Table View */}
            <AgentPerformancePanel
                displayedAgentStats={displayedAgentStats}
                filteredAgentStats={agentStats}
                viewMode={viewMode}
                statsFilter={statsFilter}
                selectedSite={selectedSite}
                selectedRole={selectedRole}
                users={users}
                selectedUserIds={selectedUserIds}
                sortConfig={sortConfig}
                onSort={handleSort}
                onToggleSelection={toggleUserSelection}
                onViewDetail={setSelectedAgentDetail}
                onEditUser={handleEditUser}
                onToggleActive={(vars) => toggleActiveMutation.mutate(vars)}
                onResetPassword={(u) => { setSelectedUser(u); setIsResetPasswordOpen(true); }}
            />

            {/* Users by Role - Collapsible Sections (shows all users from paginated API) */}
            <UsersByRoleSection
                isLoading={isLoading}
                isError={isError}
                error={error}
                onRetry={() => refetch()}
                filteredUsers={filteredUsers}
                usersByRole={usersByRole}
                displayMode={displayMode}
                searchQuery={searchQuery}
                deferredSearchQuery={deferredSearchQuery}
                selectedSite={selectedSite}
                selectedRole={selectedRole}
                selectedUserIds={selectedUserIds}
                onClearSearch={() => setSearchQuery('')}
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
                presets={presets}
                onApplyPreset={handleApplyPreset}
                applyingPresetUserId={applyingPresetUserId}
                onApplyRole={handleApplyRole}
                applyingRoleUserId={applyingRoleUserId}
            />

            {/* P1-2 + P1-3: Sticky Pagination with Page Size Selector */}
            {paginationMeta && (
                <AgentPaginationBar
                    meta={paginationMeta}
                    pageSize={pageSize}
                    pageSizeOptions={PAGE_SIZE_OPTIONS}
                    onPageSizeChange={(size) => { setPageSize(size); setCurrentPage(1); }}
                    onPrev={() => setCurrentPage(p => Math.max(1, p - 1))}
                    onNext={() => setCurrentPage(p => p + 1)}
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

            {/* Keyboard Shortcuts Help */}
            <KeyboardShortcutsHelpDialog open={showKeyboardHelp} onClose={() => setShowKeyboardHelp(false)} />
        </div>
    );
};

export default BentoAdminAgentsPage;

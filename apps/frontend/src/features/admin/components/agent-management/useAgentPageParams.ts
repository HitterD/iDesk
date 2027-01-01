import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ROLE_ORDER, type UserRoleKey } from './agent-types';
import { FIRST_DIRECTION, USER_SORT_KEYS, USER_VIEW_KEYS, type SortDirection, type UserSortKey, type UserView } from './user-views';

/**
 * The Agent Management page keeps its tab, searches, filters and page in the URL, so Back,
 * refresh and a shared link all return to the same list. Values at their default are left out.
 */

export type AgentPageTab = 'pengguna' | 'kinerja';
export type RoleFilter = 'ALL' | UserRoleKey;
export type ViewMode = 'grid' | 'table';

export const PAGE_SIZE_OPTIONS = [20, 50, 100];
/** Roles the agent performance stats cover (backend AGENT_STATS_ROLES). */
export const AGENT_STATS_ROLES: readonly UserRoleKey[] = ['AGENT', 'AGENT_ORACLE', 'AGENT_OPERATIONAL_SUPPORT'];

const DEFAULTS = {
    tab: 'pengguna',
    q: '',
    aq: '',
    site: 'ALL',
    role: 'ALL',
    group: 'active',
    sort: 'fullName',
    dir: '',
    page: '1',
    size: '50',
    view: 'grid',
} as const;

type ParamKey = keyof typeof DEFAULTS;
const LEGACY_STATUS_KEY = 'status';
/** Changing any of these sends the user list back to page 1. */
const LIST_FILTER_KEYS: readonly ParamKey[] = ['q', 'site', 'role', 'group', 'sort', 'dir', 'size'];

const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;

export function useAgentPageParams() {
    const [params, setParams] = useSearchParams();

    const state = useMemo(() => {
        const page = Number.parseInt(params.get('page') ?? '', 10);
        const size = Number.parseInt(params.get('size') ?? '', 10);
        const sort = oneOf<UserSortKey>(params.get('sort'), USER_SORT_KEYS, 'fullName');
        // Links saved before the quick views carried ?status=.
        const group = params.get('group') ?? params.get(LEGACY_STATUS_KEY);
        return {
            tab: oneOf<AgentPageTab>(params.get('tab'), ['pengguna', 'kinerja'], 'pengguna'),
            search: params.get('q') ?? '',
            agentSearch: params.get('aq') ?? '',
            site: params.get('site') || 'ALL',
            role: oneOf<RoleFilter>(params.get('role'), ['ALL', ...ROLE_ORDER], 'ALL'),
            group: oneOf<UserView>(group, USER_VIEW_KEYS, 'active'),
            sort,
            sortDirection: oneOf<SortDirection>(params.get('dir'), ['ASC', 'DESC'], FIRST_DIRECTION[sort]),
            page: Number.isFinite(page) && page > 0 ? page : 1,
            pageSize: PAGE_SIZE_OPTIONS.includes(size) ? size : Number(DEFAULTS.size),
            viewMode: oneOf<ViewMode>(params.get('view'), ['grid', 'table'], 'grid'),
        };
    }, [params]);

    /** Writes changes into the URL without adding a history entry per keystroke. */
    const update = useCallback((changes: Partial<Record<ParamKey, string | number>>) => {
        setParams((prev) => {
            const next = new URLSearchParams(prev);
            if ('group' in changes) next.delete(LEGACY_STATUS_KEY);
            for (const [key, raw] of Object.entries(changes) as [ParamKey, string | number][]) {
                const value = String(raw);
                if (value === '' || value === DEFAULTS[key]) next.delete(key);
                else next.set(key, value);
            }
            if (LIST_FILTER_KEYS.some((key) => key in changes) && !('page' in changes)) next.delete('page');
            return next;
        }, { replace: true });
    }, [setParams]);

    const resetListFilters = useCallback(() => {
        update({ q: '', role: 'ALL', group: 'active', site: 'ALL' });
    }, [update]);

    return { ...state, update, resetListFilters };
}

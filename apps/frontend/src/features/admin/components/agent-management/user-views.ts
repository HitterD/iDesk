import type { RoleFilter } from './useAgentPageParams';

/** Quick views above the user list. Each one is a server filter plus the count the server sends with the list. */
export type UserView = 'active' | 'staff' | 'mismatch' | 'never' | 'stale' | 'inactive';

interface UserViewConfig {
    label: string;
    status: 'active' | 'inactive';
    segment?: string;
    /** Key in `meta.segmentCounts`. */
    countKey: string;
    /** Highlighted while it holds anyone: these accounts open the wrong pages. */
    needsAttention?: boolean;
}

export const USER_VIEWS: Record<UserView, UserViewConfig> = {
    active: { label: 'Semua aktif', status: 'active', countKey: 'active' },
    staff: { label: 'Staf & admin', status: 'active', segment: 'staff', countKey: 'staff' },
    mismatch: { label: 'Preset tidak cocok', status: 'active', segment: 'preset-mismatch', countKey: 'preset-mismatch', needsAttention: true },
    never: { label: 'Belum pernah login', status: 'active', segment: 'never-logged-in', countKey: 'never-logged-in' },
    stale: { label: 'Tidak login 90+ hari', status: 'active', segment: 'stale-login', countKey: 'stale-login' },
    inactive: { label: 'Nonaktif', status: 'inactive', countKey: 'inactive' },
};
export const USER_VIEW_KEYS = Object.keys(USER_VIEWS) as UserView[];

export type UserSortKey = 'fullName' | 'access' | 'site' | 'lastActiveAt';
export type SortDirection = 'ASC' | 'DESC';

/** The direction a column starts in: most access and the latest login are what people look for first. */
export const FIRST_DIRECTION: Record<UserSortKey, SortDirection> = { fullName: 'ASC', access: 'ASC', site: 'ASC', lastActiveAt: 'DESC' };
export const USER_SORT_KEYS = Object.keys(FIRST_DIRECTION) as UserSortKey[];

export interface UserListFilters {
    search: string;
    site: string;
    role: RoleFilter;
    view: UserView;
}

/** Filters as the API names them. The list and the export both use this, so the file holds what the list shows. */
export function userFilterParams({ search, site, role, view }: UserListFilters, siteKey: 'siteCode' | 'site'): Record<string, string> {
    const { status, segment } = USER_VIEWS[view];
    return {
        status,
        ...(segment && { segment }),
        ...(search && { search }),
        ...(site !== 'ALL' && { [siteKey]: site }),
        ...(role !== 'ALL' && { role }),
    };
}

import { SelectQueryBuilder } from 'typeorm';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import { buildUserSearchClause, parseRoleList, type UserStatusFilter } from './user-list-search.util';

/** Groups an admin looks for on the user list. They narrow the list next to `status`, never instead of it. */
export const USER_SEGMENTS = ['staff', 'preset-mismatch', 'never-logged-in', 'stale-login'] as const;
export type UserSegment = (typeof USER_SEGMENTS)[number];

/** Filters shared by the user list, its counts, the agent stats and the export. */
export interface UserListFilterOptions {
    search?: string;
    siteCode?: string;
    role?: string;
    /** Comma-separated roles (the agent tab asks for every agent role at once). */
    roles?: string;
    status?: UserStatusFilter;
    segment?: UserSegment;
    /** Only these accounts (export of the checked rows). */
    userIds?: string[];
}

const STALE_LOGIN_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the applied preset belongs to the role. Same rule as the frontend `presetsForRole`
 * (agent-management/access-rules.ts): HC and Procurement presets are stored with targetRole MANAGER and
 * told apart by name. `CAST(...)` instead of `::` because TypeORM only rewrites `alias.column` before a space or bracket.
 */
const PRESET_TARGET_OF_ROLE = `CASE WHEN CAST(user.role AS text) LIKE 'AGENT%' THEN 'AGENT' WHEN user.role IN ('MANAGER', 'ADMIN') THEN CAST(user.role AS text) ELSE 'USER' END`;
const PRESET_FITS_ROLE = `CASE
    WHEN user.role = 'HC_ADMIN' THEN LOWER(preset.name) LIKE 'admin hc%'
    WHEN user.role = 'PROCUREMENT_ADMIN' THEN LOWER(preset.name) LIKE 'admin procurement%'
    WHEN LOWER(preset.name) LIKE 'admin hc%' OR LOWER(preset.name) LIKE 'admin procurement%' THEN FALSE
    ELSE preset.targetRole = ${PRESET_TARGET_OF_ROLE} OR LOWER(preset.name) LIKE LOWER(${PRESET_TARGET_OF_ROLE}) || '%'
END`;

const SEGMENT_SQL: Record<UserSegment, string> = {
    staff: `user.role <> 'USER'`,
    'preset-mismatch': `(preset.id IS NOT NULL AND NOT (${PRESET_FITS_ROLE}))`,
    'never-logged-in': 'user.lastActiveAt IS NULL',
    'stale-login': 'user.lastActiveAt < :staleBefore',
};

const staleBefore = (): Date => new Date(Date.now() - STALE_LOGIN_DAYS * DAY_MS);

/** Retired presets are left out: the pickers do not offer them, so there is nothing to compare with. */
const joinPreset = (qb: SelectQueryBuilder<User>): void => {
    qb.leftJoin('user.appliedPreset', 'preset', 'preset.isActive = TRUE');
};

/** Needs the `site` alias joined by the caller. */
export function applyUserListFilters(qb: SelectQueryBuilder<User>, options: UserListFilterOptions, includeRole = true): void {
    const searchClause = buildUserSearchClause(options.search);
    if (searchClause) {
        qb.andWhere(searchClause.condition, searchClause.params);
    }
    if (options.siteCode && options.siteCode !== 'ALL') {
        qb.andWhere('site.code = :siteCode', { siteCode: options.siteCode });
    }
    if (includeRole && options.role) {
        qb.andWhere('user.role = :role', { role: options.role });
    }
    const roleList = includeRole ? parseRoleList(options.roles) : [];
    if (roleList.length > 0) {
        qb.andWhere('user.role IN (:...roleList)', { roleList });
    }
    if (options.status === 'active' || options.status === 'inactive') {
        qb.andWhere('user.isActive = :isActive', { isActive: options.status === 'active' });
    }
    if (options.segment) {
        if (options.segment === 'preset-mismatch') joinPreset(qb);
        qb.andWhere(SEGMENT_SQL[options.segment], options.segment === 'stale-login' ? { staleBefore: staleBefore() } : {});
    }
    if (options.userIds) {
        qb.andWhere('user.id IN (:...userIds)', { userIds: options.userIds });
    }
    qb.andWhere("user.email NOT LIKE :deletedPrefix", { deletedPrefix: 'deleted_%' });
}

/** How many accounts each group holds, for the same search, site and role. Every group counts active accounts only. */
export type UserSegmentCounts = Record<'active' | 'inactive' | UserSegment, number>;

const COUNT_COLUMNS: Record<keyof UserSegmentCounts, string> = {
    active: 'user.isActive = TRUE',
    inactive: 'user.isActive = FALSE',
    staff: `user.isActive = TRUE AND ${SEGMENT_SQL.staff}`,
    'preset-mismatch': `user.isActive = TRUE AND ${SEGMENT_SQL['preset-mismatch']}`,
    'never-logged-in': `user.isActive = TRUE AND ${SEGMENT_SQL['never-logged-in']}`,
    'stale-login': `user.isActive = TRUE AND ${SEGMENT_SQL['stale-login']}`,
};

export async function countUserSegments(qb: SelectQueryBuilder<User>, options: UserListFilterOptions): Promise<UserSegmentCounts> {
    qb.leftJoin('user.site', 'site');
    joinPreset(qb);
    applyUserListFilters(qb, { ...options, status: undefined, segment: undefined });
    qb.select([]).setParameter('staleBefore', staleBefore());
    for (const [key, condition] of Object.entries(COUNT_COLUMNS)) {
        qb.addSelect(`COUNT(*) FILTER (WHERE ${condition} )`, key);
    }
    const row = await qb.getRawOne<Record<string, string>>();
    return Object.fromEntries(
        Object.keys(COUNT_COLUMNS).map((key) => [key, Number.parseInt(row?.[key] ?? '0', 10)]),
    ) as UserSegmentCounts;
}

/** Most access first. */
const ACCESS_ORDER: readonly UserRole[] = [
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
    UserRole.AGENT_MOBILE_DEV,
    UserRole.AGENT_WEB_DEV,
    UserRole.AGENT_ORACLE,
    UserRole.AGENT_ADMIN,
    UserRole.AGENT,
    UserRole.PROCUREMENT_ADMIN,
    UserRole.HC_ADMIN,
    UserRole.USER,
];
const ACCESS_RANK_ALIAS = 'access_rank';
const ACCESS_RANK_SQL = `CASE CAST(user.role AS text) ${ACCESS_ORDER.map((role, rank) => `WHEN '${role}' THEN ${rank}`).join(' ')} ELSE ${ACCESS_ORDER.length} END`;

const DEFAULT_SORT_COLUMN = 'user.fullName';
const SORT_COLUMNS: ReadonlyMap<string, string> = new Map([
    ['fullName', DEFAULT_SORT_COLUMN],
    ['email', 'user.email'],
    ['createdAt', 'user.createdAt'],
    ['role', 'user.role'],
    ['site', 'site.code'],
    ['lastActiveAt', 'user.lastActiveAt'],
    ['access', ACCESS_RANK_ALIAS],
]);

/** Names repeat among thousands of accounts, so the id decides last and no row moves between two pages. */
export function applyUserListSort(qb: SelectQueryBuilder<User>, sortBy: string, sortOrder: 'ASC' | 'DESC'): void {
    const column = SORT_COLUMNS.get(sortBy) ?? DEFAULT_SORT_COLUMN;
    if (sortBy === 'access') qb.addSelect(ACCESS_RANK_SQL, ACCESS_RANK_ALIAS);
    if (sortBy === 'lastActiveAt') {
        // An account that never logged in counts as the longest absence.
        qb.orderBy(column, sortOrder, sortOrder === 'DESC' ? 'NULLS LAST' : 'NULLS FIRST');
    } else {
        qb.orderBy(column, sortOrder);
    }
    if (column !== DEFAULT_SORT_COLUMN) qb.addOrderBy(DEFAULT_SORT_COLUMN, 'ASC');
    qb.addOrderBy('user.id', 'ASC');
}

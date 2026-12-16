import { UserRole } from './enums/user-role.enum';

/** Account status filter for the user list. Absent means every account (old behaviour). */
export const USER_STATUS_FILTERS = ['active', 'inactive', 'all'] as const;
export type UserStatusFilter = (typeof USER_STATUS_FILTERS)[number];

/** Rank column added to the query when searching by NIK, so the exact NIK sorts first. */
export const NIK_RANK_ALIAS = 'nik_rank';

const DIGITS_ONLY = /^\d+$/;
const LEADING_ZEROS = /^0+/;

export interface UserSearchClause {
    condition: string;
    params: Record<string, string>;
    /** Set for a NIK search: select expression that is 0 for the exact NIK and 1 otherwise. */
    nikRankExpression?: string;
}

/**
 * Turns the list search box into a WHERE clause.
 *
 * Digits only means a NIK: it matches NIKs that start with those digits. HRIS NIKs are
 * zero-padded (00000024), so leading zeros are ignored on both sides and "24" and
 * "00000024" both find 00000024. Anything else searches name and email as before.
 */
export function buildUserSearchClause(search?: string): UserSearchClause | null {
    const term = search?.trim();
    if (!term) return null;

    if (!DIGITS_ONLY.test(term)) {
        return {
            condition: '(user.fullName ILIKE :search OR user.email ILIKE :search)',
            params: { search: `%${term}%` },
        };
    }

    const significant = term.replace(LEADING_ZEROS, '');
    if (!significant) {
        // Only zeros typed: match the zeros literally rather than every NIK.
        return {
            condition: 'user.employeeId LIKE :nikRaw',
            params: { nikRaw: `${term}%` },
        };
    }

    return {
        condition: "LTRIM(user.employeeId, '0') LIKE :nikPrefix",
        params: { nikPrefix: `${significant}%`, nikExact: significant },
        nikRankExpression: "CASE WHEN LTRIM(user.employeeId, '0') = :nikExact THEN 0 ELSE 1 END",
    };
}

/** Comma-separated roles from the query string, keeping only real roles. */
export function parseRoleList(roles?: string): UserRole[] {
    if (!roles) return [];
    const valid = new Set<string>(Object.values(UserRole));
    return roles
        .split(',')
        .map((role) => role.trim())
        .filter((role): role is UserRole => valid.has(role));
}

import type { PermissionPreset } from '@/hooks/usePermissions';
import type { Site, User } from '@/types/admin.types';
import { presetsForRole } from './access-rules';
import { getRoleLabel, type UserRoleKey } from './agent-types';

export type BulkAction = 'role' | 'preset' | 'site' | 'deactivate' | 'activate' | 'delete';

/** An action together with the value picked for it. */
export type BulkChange =
    | { action: 'role'; role: UserRoleKey }
    | { action: 'preset'; preset: PermissionPreset }
    | { action: 'site'; site: Site }
    | { action: 'deactivate' }
    | { action: 'activate' }
    | { action: 'delete' };

export interface SkippedUser {
    user: User;
    reason: string;
}

export interface BulkPlan {
    change: User[];
    skip: SkippedUser[];
}

export const isActiveUser = (user: User): boolean => user.isActive !== false;
export const siteIdOf = (user: User): string | undefined => user.site?.id ?? user.siteId ?? undefined;

/** Actions that could cost the admin their own access. */
const NEVER_ON_SELF: ReadonlySet<BulkAction> = new Set(['role', 'deactivate', 'delete']);

function skipReason(user: User, action: BulkAction, change: BulkChange | null, presets: readonly PermissionPreset[]): string | null {
    if (action === 'deactivate' && !isActiveUser(user)) return 'Sudah nonaktif';
    if (action === 'activate' && isActiveUser(user)) return 'Sudah aktif';
    if (change?.action === 'role' && user.role === change.role) return `Sudah ${getRoleLabel(change.role)}`;
    if (change?.action === 'site' && siteIdOf(user) === change.site.id) return `Sudah di ${change.site.code}`;
    if (change?.action === 'preset') {
        if (!presetsForRole(user.role, presets).some((p) => p.id === change.preset.id)) return `Bukan untuk role ${getRoleLabel(user.role)}`;
        if (user.appliedPresetId === change.preset.id) return 'Sudah memakai preset ini';
    }
    return null;
}

/** Who changes, who is left alone, and why. The dialog shows it and only `change` is sent. */
export function planBulk(
    users: readonly User[],
    action: BulkAction,
    change: BulkChange | null,
    { currentUserId, presets }: { currentUserId: string | undefined; presets: readonly PermissionPreset[] },
): BulkPlan {
    const rows = users.map((user) => ({
        user,
        reason: user.id === currentUserId && NEVER_ON_SELF.has(action) ? 'Akunmu sendiri' : skipReason(user, action, change, presets),
    }));
    return {
        change: rows.filter((row) => row.reason === null).map((row) => row.user),
        skip: rows.flatMap(({ user, reason }) => (reason === null ? [] : [{ user, reason }])),
    };
}

/** Presets that fit at least one of the users; the plan skips the users a picked preset is not for. */
export const presetsForUsers = (users: readonly User[], presets: readonly PermissionPreset[]): PermissionPreset[] => {
    const allowed = new Set(users.flatMap((user) => presetsForRole(user.role, presets).map((p) => p.id)));
    return presets.filter((p) => allowed.has(p.id));
};

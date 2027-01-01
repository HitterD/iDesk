import type { PermissionPreset } from '@/hooks/usePermissions';
import type { UserRoleKey } from './agent-types';

/** What the rules need from a preset; the dialogs pass their own, wider types. */
type PresetLike = Pick<PermissionPreset, 'name' | 'targetRole'>;

/** Presets stored with targetRole MANAGER (the entity has no HC or Procurement role), told apart by name. */
const NAMED_PRESET_PREFIX: Partial<Record<string, string>> = {
    HC_ADMIN: 'admin hc',
    PROCUREMENT_ADMIN: 'admin procurement',
};

const hasPrefix = (preset: PresetLike, prefix: string) => (preset.name || '').toLowerCase().startsWith(prefix);

/** Presets that belong to a role. */
export function presetsForRole<P extends PresetLike>(role: string, presets: readonly P[] | undefined): P[] {
    if (!presets) return [];
    if (!role) return [...presets];
    const namedPrefix = NAMED_PRESET_PREFIX[role];
    if (namedPrefix) return presets.filter((p) => hasPrefix(p, namedPrefix));

    const target = role.startsWith('AGENT') ? 'AGENT' : role === 'MANAGER' || role === 'ADMIN' ? role : 'USER';
    const otherDepartments = Object.values(NAMED_PRESET_PREFIX) as string[];
    return presets.filter((p) =>
        !otherDepartments.some((prefix) => hasPrefix(p, prefix))
        && (p.targetRole === target || hasPrefix(p, target.toLowerCase())));
}

/** Mirrors backend `PermissionsService.resolveDefaultPresetId`; the server decides, this only previews. */
export const DEFAULT_PRESET_NAME: Record<UserRoleKey, string> = {
    USER: 'User',
    AGENT: 'Agent',
    AGENT_ADMIN: 'Agent',
    AGENT_OPERATIONAL_SUPPORT: 'Agent Operational Support',
    AGENT_ORACLE: 'Agent Oracle',
    AGENT_WEB_DEV: 'Agent Web Developer',
    AGENT_MOBILE_DEV: 'Agent Mobile Developer',
    MANAGER: 'Manager',
    HC_ADMIN: 'Admin HC',
    PROCUREMENT_ADMIN: 'Admin Procurement',
    ADMIN: 'Admin',
};

export const defaultPresetFor = <P extends PresetLike>(role: UserRoleKey, presets: readonly P[]): P | undefined =>
    presets.find((p) => p.name === DEFAULT_PRESET_NAME[role]);

/** Page names as one list for every role, in menu order. Retired page keys are left out on purpose. */
const PAGE_NAMES: ReadonlyArray<readonly [key: string, name: string]> = [
    ['my_dashboard', 'Dashboard Saya'],
    ['dashboard', 'Dashboard'],
    ['tickets', 'Tiket'],
    ['oracle_k2_tickets', 'Tiket Oracle K2'],
    ['web_dev_tickets', 'Tiket Web Developer'],
    ['mobile_dev_tickets', 'Tiket Mobile Developer'],
    ['devices_access', 'Perangkat & Akses'],
    ['zoom_calendar', 'Zoom Calendar'],
    ['knowledge_base', 'Knowledge Base'],
    ['notifications', 'Notifikasi'],
    ['reports', 'Reports'],
    ['renewal', 'Renewal Hub'],
    ['workloads', 'Workloads'],
    ['csi_admin_ict', 'Admin CSI ICT'],
    ['csi_admin_hc', 'Admin CSI HC'],
    ['csi_admin_procurement', 'Admin CSI Procurement'],
    ['agents', 'Agents'],
    ['automation', 'Automation'],
    ['audit_logs', 'Audit Logs'],
    ['system_health', 'System Health'],
    ['data_wipe', 'Hapus Data'],
    ['settings', 'Settings'],
];

type PagesOf = Pick<PermissionPreset, 'pageAccess'>;

export const pagesOf = (preset: PagesOf | undefined): string[] =>
    PAGE_NAMES.filter(([key]) => preset?.pageAccess?.[key] === true).map(([, name]) => name);

/** Pages that open and close when the account moves from one preset to the other. */
export function pageChanges(from: PagesOf | undefined, to: PagesOf | undefined): { opens: string[]; closes: string[] } {
    const before = pagesOf(from);
    const after = pagesOf(to);
    return {
        opens: after.filter((page) => !before.includes(page)),
        closes: before.filter((page) => !after.includes(page)),
    };
}

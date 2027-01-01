import React from 'react';
import { Pencil, KeyRound, Power, Trash2, CheckSquare, Square, MoreHorizontal, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { User } from '@/types/admin.types';
import { getRoleLabel, highlightText, formatLastActive, type UserRoleKey } from './agent-utils';
import { RolePicker } from './RolePicker';
import { PresetPicker } from './PresetPicker';
import type { PermissionPreset } from '@/hooks/usePermissions';
import { PresenceDot, PresenceBadge } from '@/components/ui/PresenceDot';
import { DashAvatar } from '@/features/dashboard/components/DashboardParts';
import { ResBub, ResRow, ResTable } from '@/components/resources/ResourceParts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import '@/components/management/management.css';

/** Mockup agents.html `.table.d` columns: user, role, site, status, presence, preset, actions, select. */
const USER_COLS = 'minmax(240px,1.6fr) 160px 64px 92px 120px 180px 112px 40px';
/** Card rows (<=860px): name and checkbox, then role beside preset, then the buttons (`.mg-u-*`). */
const USER_COLS_MOBILE = 'minmax(0,1fr) minmax(0,1fr) 40px';

/** Changing role and preset from the row. Admins only: the server refuses everyone else. */
export interface RowAccessControls {
    presets: readonly PermissionPreset[];
    currentUserId: string | undefined;
    savingIds: ReadonlySet<string>;
    onChangeRole: (user: User, role: UserRoleKey) => void;
    onChangePreset: (user: User, preset: PermissionPreset) => void;
    onManagePresets: () => void;
}

const copyNik = async (nik: string) => {
    try {
        await navigator.clipboard.writeText(nik);
        toast.success(`NIK ${nik} disalin`);
    } catch {
        toast.error('NIK tidak bisa disalin dari browser ini');
    }
};

/** NIK with a one-click copy, or a plain note for accounts made by hand. */
const NikLine: React.FC<{ user: User; searchQuery: string }> = ({ user, searchQuery }) => {
    if (!user.employeeId) {
        return <span className="res-muted">Tanpa NIK</span>;
    }
    const nik = user.employeeId;
    return (
        <button type="button" onClick={() => copyNik(nik)} className="inline-flex items-center gap-1 tabular-nums hover:text-[hsl(var(--idesk-sapphire))]"
            title="Salin NIK" aria-label={`Salin NIK ${nik}`}>
            NIK {highlightText(nik, searchQuery)}<Copy className="w-3 h-3" aria-hidden="true" />
        </button>
    );
};

export const UnifiedUserTable: React.FC<{
    users: User[];
    searchQuery: string;
    onEdit: (user: User) => void;
    onDelete: (user: User) => void;
    onSetActive: (user: User, isActive: boolean) => void;
    onResetPassword: (user: User) => void;
    selectedIds: ReadonlySet<string>;
    onToggleSelection: (id: string) => void;
    onSelectAll: () => void;
    /** Omitted: role and preset are shown as text. */
    access?: RowAccessControls;
}> = ({ users, searchQuery, onEdit, onDelete, onSetActive, onResetPassword, selectedIds, onToggleSelection, onSelectAll, access }) => {
    const allSelected = users.length > 0 && users.every(u => selectedIds.has(u.id));

    return (
        <ResTable label="Daftar user" cols={USER_COLS} colsMobile={USER_COLS_MOBILE}
            head={(
                <>
                    <span>User</span><span>Role</span><span>Site</span><span>Status</span><span>Presence</span><span>Preset</span>
                    <span className="is-right">Aksi</span>
                    <span className="flex justify-center">
                        <button type="button" onClick={onSelectAll} role="checkbox" aria-checked={allSelected}
                            aria-label={allSelected ? 'Batalkan pilih semua user' : 'Pilih semua user di halaman ini'} className="res-icon-btn">
                            {allSelected ? <CheckSquare className="text-[hsl(var(--idesk-sapphire))]" aria-hidden="true" /> : <Square aria-hidden="true" />}
                        </button>
                    </span>
                </>
            )}
            foot={<><span>Menampilkan {users.length} user</span><span className="res-muted">{access ? 'Klik Role atau Preset untuk menggantinya' : 'Hanya Admin yang bisa mengganti role dan preset'}</span></>}>
            {users.map((user) => {
                const active = user.isActive !== false;
                const isSelf = access !== undefined && user.id === access.currentUserId;
                const checkedCount = selectedIds.has(user.id) ? selectedIds.size : 0;
                return (
                    <ResRow key={user.id} className="is-static">
                        <div className="queue-person mg-u-person">
                            <span className="relative flex-none">
                                <DashAvatar name={user.fullName || '?'} />
                                {/* The Presence column states this in words for screen readers. */}
                                <PresenceDot userId={user.id} size="sm" ringed decorative className="absolute -bottom-0.5 -right-0.5" />
                            </span>
                            <div className="min-w-0">
                                <b>{highlightText(user.fullName, searchQuery)}</b>
                                <small className="flex flex-wrap items-center gap-x-1.5">
                                    <NikLine user={user} searchQuery={searchQuery} />
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{highlightText(user.email, searchQuery)}</span>
                                </small>
                            </div>
                        </div>
                        <span className="mg-u-role min-w-0">
                            <small className="mg-u-label" aria-hidden="true">Role</small>
                            {access
                                ? <RolePicker user={user} presets={access.presets} isSelf={isSelf} isSaving={access.savingIds.has(user.id)}
                                    selectedCount={checkedCount} onChange={(role) => access.onChangeRole(user, role)} />
                                : <ResBub color="var(--dash-gray)" plain>{getRoleLabel(user.role)}</ResBub>}
                        </span>
                        <span className="res-hide-m">{user.site ? <ResBub color="var(--dash-gray)" mono plain>{user.site.code}</ResBub> : <span className="res-muted">—</span>}</span>
                        <span className="res-hide-m">
                            <ResBub color={active ? 'var(--dash-green)' : 'var(--dash-red)'} ink={active ? 'var(--dash-ink-green)' : 'var(--dash-ink-red)'}>{active ? 'Aktif' : 'Nonaktif'}</ResBub>
                        </span>
                        <span className="res-hide-m text-xs min-w-0">
                            <PresenceBadge userId={user.id} />
                            <span className="block mt-0.5 res-muted truncate">{formatLastActive(user.lastActiveAt)}</span>
                        </span>
                        <span className="mg-u-preset min-w-0">
                            <small className="mg-u-label" aria-hidden="true">Preset</small>
                            {access ? (
                                <PresetPicker user={user} presets={access.presets} isSaving={access.savingIds.has(user.id)} selectedCount={checkedCount}
                                    onChange={(preset) => access.onChangePreset(user, preset)} onManagePresets={access.onManagePresets} />
                            ) : user.appliedPresetName ? <ResBub color="var(--dash-gray)" plain>{user.appliedPresetName}</ResBub> : <span className="res-muted text-xs">Tanpa preset</span>}
                        </span>
                        <span className="res-acts mg-u-acts" role="group" aria-label={`Aksi ${user.fullName}`}>
                            <button type="button" onClick={() => onEdit(user)} className="res-icon-btn" title="Edit" aria-label={`Edit ${user.fullName}`}><Pencil aria-hidden="true" /></button>
                            <button type="button" onClick={() => onResetPassword(user)} className="res-icon-btn" title="Reset password" aria-label={`Reset password ${user.fullName}`}><KeyRound aria-hidden="true" /></button>
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <button type="button" className="res-icon-btn" title="Lainnya" aria-label={`Aksi lain untuk ${user.fullName}`}><MoreHorizontal aria-hidden="true" /></button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    {/* Your own account: one click here would lock you out. */}
                                    <DropdownMenuItem onSelect={() => onSetActive(user, !active)} disabled={isSelf}>
                                        <Power aria-hidden="true" />{active ? 'Nonaktifkan' : 'Aktifkan'}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onSelect={() => onDelete(user)} disabled={isSelf} variant="destructive">
                                        <Trash2 aria-hidden="true" />Hapus permanen…
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </span>
                        <span className="flex justify-center mg-u-pick">
                            <button type="button" onClick={() => onToggleSelection(user.id)} role="checkbox" aria-checked={selectedIds.has(user.id)}
                                aria-label={`Pilih ${user.fullName}`} className="res-icon-btn">
                                {selectedIds.has(user.id) ? <CheckSquare className="text-[hsl(var(--idesk-sapphire))]" aria-hidden="true" /> : <Square aria-hidden="true" />}
                            </button>
                        </span>
                    </ResRow>
                );
            })}
        </ResTable>
    );
};

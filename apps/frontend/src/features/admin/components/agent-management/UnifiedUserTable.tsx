import { useRef, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronsUpDown, Copy, KeyRound, Minus, MoreHorizontal, Pencil, Power, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PresenceDot } from '@/components/ui/PresenceDot';
import { ResRow, ResTable } from '@/components/resources/ResourceParts';
import { DashAvatar } from '@/features/dashboard/components/DashboardParts';
import type { PermissionPreset } from '@/hooks/usePermissions';
import { useIsUserOnline } from '@/hooks/usePresence';
import { cn } from '@/lib/utils';
import type { User } from '@/types/admin.types';
import { PresetPicker } from './PresetPicker';
import { RolePicker } from './RolePicker';
import { describeLastLogin, getRoleLabel, highlightText, type UserRoleKey } from './agent-utils';
import { isActiveUser } from './bulk-plan';
import type { SortDirection, UserSortKey } from './user-views';
import '@/components/management/management.css';

/** Checkbox, user, role, preset, site, last login, buttons. */
const USER_COLS = '36px minmax(200px,1.7fr) minmax(140px,.9fr) minmax(150px,1fr) 52px 118px 76px';
/** Cards on a phone: checkbox, name, menu; then site and last login; then role beside preset (`.mg-u-*`). */
const USER_COLS_MOBILE = '40px minmax(0,1fr) minmax(0,1fr) 44px';

/** Changing role and preset from the row. Admins only: the server refuses everyone else. */
export interface RowAccessControls {
    presets: readonly PermissionPreset[];
    currentUserId: string | undefined;
    savingIds: ReadonlySet<string>;
    onChangeRole: (user: User, role: UserRoleKey) => void;
    onChangePreset: (user: User, preset: PermissionPreset) => void;
    onManagePresets: () => void;
}

export interface UserRowActions {
    /** Opens the account with its profile ready to edit. */
    onEdit: (user: User) => void;
    onDelete: (user: User) => void;
    onSetActive: (user: User, isActive: boolean) => void;
    onResetPassword: (user: User) => void;
}

interface UnifiedUserTableProps extends UserRowActions {
    users: User[];
    onOpen: (user: User) => void;
    /** The account that is open beside the list. */
    openId?: string;
    searchQuery: string;
    selectedIds: ReadonlySet<string>;
    onToggleSelection: (id: string) => void;
    onSelectAll: () => void;
    sort: UserSortKey;
    sortDirection: SortDirection;
    onSort: (key: UserSortKey) => void;
    /** Omitted: role and preset are shown as text. */
    access?: RowAccessControls;
    /** Pager. */
    foot?: ReactNode;
}

export function UnifiedUserTable({ users, onOpen, openId, searchQuery, selectedIds, onToggleSelection, onSelectAll, sort, sortDirection, onSort, access, foot, ...actions }: UnifiedUserTableProps) {
    const checked = users.filter((user) => selectedIds.has(user.id)).length;
    const allState = checked === 0 ? false : checked === users.length ? true : 'mixed';
    const sortProps = { sort, direction: sortDirection, onSort };

    return (
        <ResTable label="Daftar user" cols={USER_COLS} colsMobile={USER_COLS_MOBILE} className="mg-u-list" foot={foot}
            head={(
                <>
                    <span><CheckBox checked={allState} onClick={onSelectAll} label={allState === true ? 'Batalkan pilih semua user' : 'Pilih semua user di halaman ini'} /></span>
                    <span aria-sort={ariaSort('fullName', sort, sortDirection)}><SortButton column="fullName" {...sortProps}>Pengguna</SortButton></span>
                    <span aria-sort={ariaSort('access', sort, sortDirection)}><SortButton column="access" {...sortProps}>Role</SortButton></span>
                    <span>Preset</span>
                    <span aria-sort={ariaSort('site', sort, sortDirection)}><SortButton column="site" {...sortProps}>Site</SortButton></span>
                    <span aria-sort={ariaSort('lastActiveAt', sort, sortDirection)}><SortButton column="lastActiveAt" {...sortProps}>Login terakhir</SortButton></span>
                    <span><span className="sr-only">Aksi</span></span>
                </>
            )}>
            {users.map((user) => {
                const isSelected = selectedIds.has(user.id);
                const checkedCount = isSelected ? selectedIds.size : 0;
                const isSelf = access !== undefined && user.id === access.currentUserId;
                return (
                    <ResRow key={user.id} className={cn('is-static', isSelected && 'is-selected', user.id === openId && 'is-open')}>
                        <span className="mg-u-pick"><CheckBox checked={isSelected} onClick={() => onToggleSelection(user.id)} label={`Pilih ${user.fullName}`} /></span>
                        <div className="queue-person mg-u-person"><Person user={user} searchQuery={searchQuery} isSelf={isSelf} isOpen={user.id === openId} onOpen={() => onOpen(user)} /></div>
                        <span className="mg-u-role min-w-0">
                            <small className="mg-u-label" aria-hidden="true">Role</small>
                            {access
                                ? <RolePicker user={user} presets={access.presets} isSelf={isSelf} isSaving={access.savingIds.has(user.id)}
                                    selectedCount={checkedCount} onChange={(role) => access.onChangeRole(user, role)} />
                                : getRoleLabel(user.role)}
                        </span>
                        <span className="mg-u-preset min-w-0">
                            <small className="mg-u-label" aria-hidden="true">Preset</small>
                            {access
                                ? <PresetPicker user={user} presets={access.presets} isSaving={access.savingIds.has(user.id)} selectedCount={checkedCount}
                                    onChange={(preset) => access.onChangePreset(user, preset)} onManagePresets={access.onManagePresets} />
                                : user.appliedPresetName ?? 'Tanpa preset'}
                        </span>
                        <span className="res-hide-m mg-u-site">{user.site?.code ?? <span className="res-muted">–</span>}</span>
                        <span className="mg-u-last"><LastLogin user={user} /></span>
                        <span className="res-acts mg-u-acts"><RowActions user={user} isSelf={isSelf} canManage={access !== undefined} {...actions} /></span>
                    </ResRow>
                );
            })}
        </ResTable>
    );
}

const ariaSort = (column: UserSortKey, sort: UserSortKey, direction: SortDirection) =>
    column !== sort ? 'none' : direction === 'ASC' ? 'ascending' : 'descending';

function SortButton({ column, sort, direction, onSort, children }: { column: UserSortKey; sort: UserSortKey; direction: SortDirection; onSort: (key: UserSortKey) => void; children: string }) {
    const isCurrent = column === sort;
    const Icon = !isCurrent ? ChevronsUpDown : direction === 'ASC' ? ArrowUp : ArrowDown;
    return <button type="button" className={cn('mg-u-sort', isCurrent && 'is-on')} onClick={() => onSort(column)}>{children}<Icon aria-hidden="true" /></button>;
}

function CheckBox({ checked, onClick, label }: { checked: boolean | 'mixed'; onClick: () => void; label: string }) {
    return (
        <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="mg-u-check" onClick={onClick}>
            <span aria-hidden="true">{checked === 'mixed' ? <Minus /> : checked && <Check />}</span>
        </button>
    );
}

function Person({ user, searchQuery, isSelf, isOpen, onOpen }: { user: User; searchQuery: string; isSelf: boolean; isOpen: boolean; onOpen: () => void }) {
    return (
        <>
            <span className="relative flex-none res-hide-m">
                <DashAvatar name={user.fullName || '?'} />
                {/* The last login column states this in words for screen readers. */}
                <PresenceDot userId={user.id} size="sm" ringed decorative className="absolute -bottom-0.5 -right-0.5" />
            </span>
            <div className="min-w-0">
                <span className="mg-u-name">
                    <button type="button" onClick={onOpen} title={`Buka ${user.fullName}`} aria-expanded={isOpen} data-open-user={user.id}>{highlightText(user.fullName, searchQuery)}</button>
                    {isSelf && <span className="mg-access-tag">Kamu</span>}
                    {!isActiveUser(user) && <span className="mg-u-tag-off">Nonaktif</span>}
                </span>
                <small className="block truncate">{user.employeeId ? <>NIK {highlightText(user.employeeId, searchQuery)}</> : 'Tanpa NIK'} · {highlightText(user.email, searchQuery)}</small>
            </div>
        </>
    );
}

function LastLogin({ user }: { user: User }) {
    const isOnline = useIsUserOnline(user.id);
    const { text, isStale, isNever } = describeLastLogin(user.lastActiveAt);
    return (
        <span className={cn(isOnline && 'is-online', !isOnline && isStale && 'is-stale', !isOnline && isNever && 'res-muted')}>
            {/* A card has no Site column and no column heads, so it spells both out. */}
            <span className="mg-u-only-m">{user.site?.code ?? 'Tanpa site'} · {!isOnline && !isNever && 'login '}</span>
            {isOnline ? 'Online' : text}
            {!isOnline && isNever && <span className="mg-u-only-m"> login</span>}
        </span>
    );
}

const copyNik = async (nik: string) => {
    try {
        await navigator.clipboard.writeText(nik);
        toast.success(`NIK ${nik} disalin`);
    } catch {
        toast.error('NIK tidak bisa disalin dari browser ini');
    }
};

function RowActions({ user, isSelf, canManage, onEdit, onResetPassword, onSetActive, onDelete }: UserRowActions & { user: User; isSelf: boolean; canManage: boolean }) {
    const active = isActiveUser(user);
    const nik = user.employeeId;
    /** Set when the panel opens from this menu, so closing the menu does not take the focus back. */
    const handsOverFocus = useRef(false);
    const edit = () => {
        handsOverFocus.current = true;
        onEdit(user);
    };
    const handleCloseFocus = (event: Event) => {
        if (handsOverFocus.current) event.preventDefault();
        handsOverFocus.current = false;
    };
    return (
        <>
            <button type="button" onClick={() => onResetPassword(user)} className="res-icon-btn res-hide-m" title="Reset password" aria-label={`Reset password ${user.fullName}`}><KeyRound aria-hidden="true" /></button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" className="res-icon-btn" title="Aksi lain" aria-label={`Aksi lain untuk ${user.fullName}`}><MoreHorizontal aria-hidden="true" /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={handleCloseFocus}>
                    {canManage && <DropdownMenuItem onSelect={edit}><Pencil aria-hidden="true" />Edit profil</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => onResetPassword(user)}><KeyRound aria-hidden="true" />Reset password</DropdownMenuItem>
                    {nik && <DropdownMenuItem onSelect={() => void copyNik(nik)}><Copy aria-hidden="true" />Salin NIK</DropdownMenuItem>}
                    {/* Admins only, as on the server. Not on your own account: one click here would lock you out. */}
                    {canManage && !isSelf && (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => onSetActive(user, !active)}><Power aria-hidden="true" />{active ? 'Nonaktifkan' : 'Aktifkan'}</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onDelete(user)} variant="destructive"><Trash2 aria-hidden="true" />Hapus permanen…</DropdownMenuItem>
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        </>
    );
}

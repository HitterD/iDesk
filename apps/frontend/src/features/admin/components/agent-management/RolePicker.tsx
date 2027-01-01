import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, Info, Loader2, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import type { PermissionPreset } from '@/hooks/usePermissions';
import { cn } from '@/lib/utils';
import type { User } from '@/types/admin.types';
import { AccessPopover } from './AccessPopover';
import { DEFAULT_PRESET_NAME, defaultPresetFor, pageChanges } from './access-rules';
import { ROLE_CONFIG, getRoleConfig, getRoleLabel, type UserRoleKey } from './agent-types';
import { personLine } from './agent-utils';

/** Menu order: who asks, the ICT team, other departments, then full access on its own at the end. */
export const ROLE_MENU: ReadonlyArray<{ heading: string; roles: readonly UserRoleKey[] }> = [
    { heading: 'Pemohon', roles: ['USER'] },
    { heading: 'ICT', roles: ['AGENT', 'AGENT_OPERATIONAL_SUPPORT', 'AGENT_ADMIN', 'AGENT_ORACLE', 'AGENT_WEB_DEV', 'AGENT_MOBILE_DEV', 'MANAGER'] },
    { heading: 'Departemen lain', roles: ['HC_ADMIN', 'PROCUREMENT_ADMIN'] },
    { heading: 'Akses penuh', roles: ['ADMIN'] },
];

interface RolePickerProps {
    user: User;
    presets: readonly PermissionPreset[];
    /** The admin's own row: locked, so a wrong click cannot cost them their access. */
    isSelf: boolean;
    isSaving: boolean;
    /** Checked rows, when this row is one of them. */
    selectedCount: number;
    onChange: (role: UserRoleKey) => void;
}

export function RolePicker({ user, presets, isSelf, isSaving, selectedCount, onChange }: RolePickerProps) {
    const [open, setOpen] = useState(false);
    const [picked, setPicked] = useState<UserRoleKey | null>(null);
    const label = getRoleLabel(user.role);
    const isStaff = user.role !== 'USER';
    const Icon = getRoleConfig(user.role).icon;

    if (isSaving) return <SavingBubble />;
    if (isSelf) {
        return (
            <span className="dash-bub mg-role-bub" title="Role akunmu sendiri tidak bisa diganti dari sini">
                <Icon aria-hidden="true" /><span className="truncate">{label}</span><Lock aria-hidden="true" />
                <span className="sr-only">, akunmu sendiri, tidak bisa diganti dari sini</span>
            </span>
        );
    }

    const handleOpenChange = (next: boolean) => {
        setOpen(next);
        if (!next) setPicked(null);
    };
    const pick = (role: UserRoleKey) => (role === user.role ? handleOpenChange(false) : setPicked(role));
    const confirm = () => {
        if (!picked) return;
        handleOpenChange(false);
        onChange(picked);
    };

    return (
        <AccessPopover open={open} onOpenChange={handleOpenChange} person={personLine(user)}
            title={!picked ? 'Ganti role' : picked === 'ADMIN' ? 'Jadikan Admin?' : 'Ganti role?'}
            trigger={(
                <button type="button" className={cn('dash-bub is-btn mg-role-bub', isStaff && 'is-staff')} aria-label={`Role ${user.fullName}: ${label}. Ganti`}>
                    {isStaff && <Icon aria-hidden="true" />}
                    <span className="truncate">{label}</span>
                    <ChevronDown className="mg-caret" aria-hidden="true" />
                </button>
            )}>
            {picked
                ? <RoleConfirm user={user} role={picked} presets={presets} onBack={() => setPicked(null)} onConfirm={confirm} />
                : <RoleOptions user={user} selectedCount={selectedCount} onPick={pick} />}
        </AccessPopover>
    );
}

/** Shown in place of the control while its change is being saved. */
export function SavingBubble() {
    return (
        <span role="status" className="dash-bub mg-role-bub">
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Menyimpan…
        </span>
    );
}

/** With several rows checked, people expect a pick to reach all of them. It does not, so say so. */
export function OnlyThisRow({ user, selectedCount }: { user: User; selectedCount: number }) {
    if (selectedCount < 2) return null;
    return (
        <p className="mg-access-note">
            <Info aria-hidden="true" />
            <span>Hanya mengganti {user.fullName}. Untuk {selectedCount} user yang dipilih, pakai tombol “{selectedCount} Selected” di atas.</span>
        </p>
    );
}

function RoleOptions({ user, selectedCount, onPick }: { user: User; selectedCount: number; onPick: (role: UserRoleKey) => void }) {
    const listRef = useRef<HTMLDivElement>(null);
    // Back from the confirmation: the button that had focus is gone, so arrow keys need the list again.
    useEffect(() => listRef.current?.focus(), []);

    return (
        <>
            <OnlyThisRow user={user} selectedCount={selectedCount} />
            <Command ref={listRef} label="Ganti role" defaultValue={user.role} loop tabIndex={0} className="picker-command">
                <CommandList className="picker-list" aria-label="Pilihan role">
                    {ROLE_MENU.map(({ heading, roles }) => (
                        <CommandGroup key={heading} heading={heading}>
                            {roles.map((role) => {
                                const { icon: RoleIcon, label, description } = ROLE_CONFIG[role];
                                const isCurrent = role === user.role;
                                return (
                                    <CommandItem key={role} value={role} data-checked={isCurrent} aria-checked={isCurrent}
                                        className="picker-option" onSelect={() => onPick(role)}>
                                        <span className={cn('mg-access-ico', role === 'ADMIN' && 'is-danger')}><RoleIcon aria-hidden="true" /></span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block font-medium">{label}</span>
                                            <span className="picker-description block">{description}</span>
                                        </span>
                                        {isCurrent && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                                    </CommandItem>
                                );
                            })}
                        </CommandGroup>
                    ))}
                </CommandList>
            </Command>
        </>
    );
}

interface RoleConfirmProps {
    user: User;
    role: UserRoleKey;
    presets: readonly PermissionPreset[];
    onBack: () => void;
    onConfirm: () => void;
}

/** What the change does, before anything is saved. */
function RoleConfirm({ user, role, presets, onBack, onConfirm }: RoleConfirmProps) {
    const current = presets.find((p) => p.id === user.appliedPresetId);
    const next = defaultPresetFor(role, presets);
    const presetName = user.appliedPresetName ?? 'Tanpa preset';
    const nextName = DEFAULT_PRESET_NAME[role];
    // Without both page lists a difference would be a guess, so none is shown.
    const changes = current?.pageAccess && next?.pageAccess ? pageChanges(current, next) : null;
    const toAdmin = role === 'ADMIN';

    return (
        <div className="mg-access-confirm">
            <div className="mg-access-body">
                <dl>
                    <dt>Role</dt>
                    <dd><span>{getRoleLabel(user.role)}</span><ArrowRight aria-label="menjadi" /><b>{getRoleLabel(role)}</b></dd>
                    <dt>Preset</dt>
                    <dd>{presetName === nextName
                        ? <><b>{nextName}</b><span>(tetap)</span></>
                        : <><span>{presetName}</span><ArrowRight aria-label="menjadi" /><b>{nextName}</b></>}</dd>
                    {changes && changes.opens.length > 0 && <><dt className="is-open">Terbuka</dt><dd>{changes.opens.join(', ')}</dd></>}
                    {changes && changes.closes.length > 0 && <><dt className="is-closed">Tertutup</dt><dd>{changes.closes.join(', ')}</dd></>}
                </dl>
                {toAdmin && (
                    <p className="mg-access-note is-danger">
                        <ShieldAlert aria-hidden="true" />
                        <span>Admin bisa menghapus data dan mengubah akses semua orang, termasuk kamu.</span>
                    </p>
                )}
                <p className="mg-access-note">
                    <LogOut aria-hidden="true" />
                    <span>{user.fullName} akan keluar dari iDesk dan perlu login lagi.</span>
                </p>
            </div>
            <div className="mg-access-foot">
                <Button variant="soft" onClick={onBack} autoFocus={toAdmin}>Kembali</Button>
                <Button variant={toAdmin ? 'danger-solid' : 'primary'} onClick={onConfirm} autoFocus={!toAdmin}>{toAdmin ? 'Jadikan Admin' : 'Ganti role'}</Button>
            </div>
        </div>
    );
}

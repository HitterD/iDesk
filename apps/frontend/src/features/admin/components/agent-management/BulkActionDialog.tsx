import { useId, useState } from 'react';
import { ArrowRight, Info, LogOut, ShieldAlert, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { Site, User } from '@/types/admin.types';
import { ROLE_MENU } from './RolePicker';
import { getRoleLabel, type UserRoleKey } from './agent-types';
import { personLine } from './agent-utils';
import { isActiveUser, planBulk, presetsForUsers, type BulkAction, type BulkChange } from './bulk-plan';

/** Typed before a permanent deletion, so it cannot happen on a reflex click. */
const DELETE_WORD = 'HAPUS';

interface BulkActionDialogProps {
    action: BulkAction;
    users: readonly User[];
    currentUserId: string | undefined;
    presets: readonly PermissionPreset[];
    sites: readonly Site[];
    isSaving: boolean;
    onConfirm: (change: BulkChange, users: User[]) => void;
    /** From deleting to the reversible alternative. */
    onDeactivateInstead: () => void;
    onClose: () => void;
}

const PICK_LABEL: Partial<Record<BulkAction, string>> = { role: 'Role baru', preset: 'Preset baru', site: 'Site baru' };

function titleOf(action: BulkAction, who: string): string {
    switch (action) {
        case 'role': return 'Ganti role';
        case 'preset': return 'Ganti preset';
        case 'site': return 'Pindah site';
        case 'deactivate': return `Nonaktifkan ${who}?`;
        case 'activate': return `Aktifkan ${who}?`;
        case 'delete': return `Hapus permanen ${who}?`;
    }
}

function confirmLabelOf(action: BulkAction, count: number): string {
    switch (action) {
        case 'role': return `Ganti role ${count} user`;
        case 'preset': return `Ganti preset ${count} user`;
        case 'site': return `Pindahkan ${count} user`;
        case 'deactivate': return `Nonaktifkan ${count} user`;
        case 'activate': return `Aktifkan ${count} user`;
        case 'delete': return 'Hapus permanen';
    }
}

function changeFor(action: BulkAction, picked: string, presets: readonly PermissionPreset[], sites: readonly Site[]): BulkChange | null {
    switch (action) {
        case 'role': return picked ? { action, role: picked as UserRoleKey } : null;
        case 'preset': {
            const preset = presets.find((p) => p.id === picked);
            return preset ? { action, preset } : null;
        }
        case 'site': {
            const site = sites.find((s) => s.id === picked);
            return site ? { action, site } : null;
        }
        default: return { action };
    }
}

/** One dialog for every change to one or many users: names first, then what it does to them. */
export function BulkActionDialog({ action, users, currentUserId, presets, sites, isSaving, onConfirm, onDeactivateInstead, onClose }: BulkActionDialogProps) {
    const [picked, setPicked] = useState('');
    const [typed, setTyped] = useState('');
    const ids = { pick: useId(), typed: useId() };
    const change = changeFor(action, picked, presets, sites);
    const plan = planBulk(users, action, change, { currentUserId, presets });
    const count = plan.change.length;
    const isDelete = action === 'delete';
    const pickLabel = PICK_LABEL[action];
    const canConfirm = change !== null && count > 0 && (!isDelete || typed.trim().toUpperCase() === DELETE_WORD);
    const canDeactivate = isDelete && plan.change.some(isActiveUser);

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !isSaving) onClose(); }}>
            <DialogContent aria-modal="true" className="mg-u-dlg">
                <div className="grid gap-1 pr-8">
                    <DialogTitle className="leading-snug">{titleOf(action, count === 1 ? plan.change[0].fullName : `${count} user`)}</DialogTitle>
                    <DialogDescription>{users.length} dipilih{plan.skip.length > 0 && `, ${plan.skip.length} dilewati`}</DialogDescription>
                </div>
                {pickLabel && (
                    <div className="grid gap-1.5">
                        <label htmlFor={ids.pick} className="text-xs font-semibold">{pickLabel}</label>
                        <select id={ids.pick} className="mg-u-select" value={picked} onChange={(e) => setPicked(e.target.value)} disabled={isSaving}>
                            <option value="">Pilih dulu…</option>
                            <PickOptions action={action} users={users} presets={presets} sites={sites} />
                        </select>
                    </div>
                )}
                <PlanList action={action} change={change} plan={plan} />
                <Consequences change={change} count={count} />
                {isDelete && (
                    <div className="grid gap-1.5">
                        <label htmlFor={ids.typed} className="text-xs font-semibold">Ketik {DELETE_WORD} untuk melanjutkan</label>
                        <Input id={ids.typed} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" disabled={isSaving} />
                    </div>
                )}
                <div className="mg-u-dlg-foot">
                    <Button variant="soft" onClick={onClose} disabled={isSaving}>Batal</Button>
                    {canDeactivate && <Button variant="soft" onClick={onDeactivateInstead} disabled={isSaving}>Nonaktifkan saja</Button>}
                    <Button variant={isDelete || picked === 'ADMIN' ? 'danger-solid' : 'primary'} loading={isSaving} disabled={!canConfirm}
                        onClick={() => { if (change) onConfirm(change, plan.change); }}>{confirmLabelOf(action, count)}</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

function PickOptions({ action, users, presets, sites }: Pick<BulkActionDialogProps, 'action' | 'users' | 'presets' | 'sites'>) {
    if (action === 'role') {
        return ROLE_MENU.map(({ heading, roles }) => (
            <optgroup key={heading} label={heading}>
                {roles.map((role) => <option key={role} value={role}>{getRoleLabel(role)}</option>)}
            </optgroup>
        ));
    }
    if (action === 'preset') return presetsForUsers(users, presets).map((p) => <option key={p.id} value={p.id}>{p.name}</option>);
    return sites.map((site) => <option key={site.id} value={site.id}>{site.code} · {site.name}</option>);
}

const currentValue = (user: User, action: BulkAction): string => {
    if (action === 'preset') return user.appliedPresetName ?? 'Tanpa preset';
    if (action === 'site') return user.site?.code ?? 'Tanpa site';
    return getRoleLabel(user.role);
};

const nextValue = (change: BulkChange | null): string | null => {
    switch (change?.action) {
        case 'role': return getRoleLabel(change.role);
        case 'preset': return change.preset.name;
        case 'site': return change.site.code;
        default: return null;
    }
};

function PlanList({ action, change, plan }: { action: BulkAction; change: BulkChange | null; plan: ReturnType<typeof planBulk> }) {
    const next = nextValue(change);
    return (
        <ul className="mg-u-names" aria-label="User yang dipilih" tabIndex={0}>
            {plan.change.map((user) => (
                <li key={user.id}>
                    <span>{personLine(user)}</span>
                    <span>{currentValue(user, action)}{next && <><ArrowRight aria-label="menjadi" /><b>{next}</b></>}</span>
                </li>
            ))}
            {plan.skip.map(({ user, reason }) => (
                <li key={user.id} className="is-skip"><span>{personLine(user)}</span><span>Dilewati: {reason}</span></li>
            ))}
        </ul>
    );
}

function Consequences({ change, count }: { change: BulkChange | null; count: number }) {
    if (!change || count === 0) return null;
    const isOne = count === 1;
    switch (change.action) {
        case 'role': return (
            <>
                {change.role === 'ADMIN' && (
                    <p className="mg-access-note is-danger"><ShieldAlert aria-hidden="true" /><span>{count} orang akan bisa menghapus data dan mengubah akses semua orang, termasuk kamu.</span></p>
                )}
                <p className="mg-access-note"><LogOut aria-hidden="true" /><span>Preset ikut pindah ke bawaan role baru, dan {isOne ? 'user ini' : 'mereka'} perlu login lagi.</span></p>
            </>
        );
        case 'deactivate': return (
            <p className="mg-access-note"><Info aria-hidden="true" /><span>{isOne ? 'User ini' : 'Mereka'} langsung keluar dan tidak bisa login. Tiket dan riwayatnya tetap ada, dan kamu bisa mengaktifkannya lagi.</span></p>
        );
        case 'delete': return (
            <p className="mg-access-note is-danger"><TriangleAlert aria-hidden="true" />
                <span>Tidak bisa diurungkan. Tiket terkait kehilangan nama pemohon dan petugasnya, dan rating yang diterima ikut terhapus. Kalau orangnya sudah keluar atau pindah, Nonaktifkan sudah cukup: login tertutup, riwayat tetap ada.</span>
            </p>
        );
        default: return null;
    }
}

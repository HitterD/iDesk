import { useCallback, useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { KeyRound, Power, TriangleAlert, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { SheetOverlay } from '@/components/ui/sheet';
import { ROUTES } from '@/config/routes';
import { DashAvatar } from '@/features/dashboard/components/DashboardParts';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useIsUserOnline } from '@/hooks/usePresence';
import { cn } from '@/lib/utils';
import type { Site, User } from '@/types/admin.types';
import { PresetPicker } from './PresetPicker';
import { RolePicker } from './RolePicker';
import { DEFAULT_PRESET_NAME, pagesOf, presetsForRole } from './access-rules';
import { getRoleLabel } from './agent-types';
import { describeLastLogin } from './agent-utils';
import { isActiveUser } from './bulk-plan';
import { useEformSigners } from './eform-signers';
import { UserProfileForm } from './UserProfileForm';
import type { RowAccessControls, UserRowActions } from './UnifiedUserTable';

interface PanelActions extends Omit<UserRowActions, 'onEdit' | 'onDelete'> {
    /** Left out where the page has no delete dialog to show. */
    onDelete?: (user: User) => void;
}

interface UserPanelProps extends PanelActions {
    user: User;
    isEditing: boolean;
    onEditingChange: (isEditing: boolean) => void;
    onHasChanges: (hasChanges: boolean) => void;
    onSaved: (saved: Partial<User>) => void;
    onClose: () => void;
    sites: readonly Site[];
    /** Admins only. Without it the panel shows the account and changes nothing in it. */
    access?: RowAccessControls;
}

const TOASTER = '[data-sonner-toaster]';

/** One account beside the list: what it may open, its profile, and what can be done with it. A sheet from the bottom on a phone. */
export function UserPanel({ user, isEditing, onEditingChange, onHasChanges, onSaved, onClose, sites, access, ...actions }: UserPanelProps) {
    const isPhone = useMediaQuery('(max-width: 860px)');
    const bodyRef = useRef<HTMLDivElement>(null);
    const isSelf = user.id === access?.currentUserId;
    const [opener] = useState(() => document.activeElement);

    const focusStart = useCallback(() => {
        bodyRef.current?.querySelector<HTMLElement>(isEditing ? 'form input' : 'h2')?.focus();
    }, [isEditing]);
    // The panel stays mounted from one account to the next, so the focus is moved by hand. Opening it is
    // handled by `onOpenAutoFocus`: its content is not in the page yet when this first runs.
    useEffect(() => focusStart(), [user.id, focusStart]);

    /** Back to the name that was clicked, unless a dialog opened from here has the focus by now. */
    const returnFocus = (event: Event) => {
        event.preventDefault();
        if (document.activeElement !== document.body) return;
        const target = document.querySelector(`[data-open-user="${user.id}"]`) ?? opener;
        if (target instanceof HTMLElement) target.focus();
    };
    const keepOpenOutside = (event: { preventDefault: () => void; target: EventTarget | null }) => {
        // Beside the list you can go on working in it. On a phone only the undo button of a message is left alone.
        if (!isPhone || (event.target instanceof Element && event.target.closest(TOASTER))) event.preventDefault();
    };
    /** Another dialog on top answers to Escape first. */
    const handleEscape = (event: KeyboardEvent) => {
        const modals = [...document.querySelectorAll('[aria-modal="true"]')];
        if (modals.some((modal) => modal !== bodyRef.current)) event.preventDefault();
    };

    return (
        <DialogPrimitive.Root open modal={isPhone} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogPrimitive.Portal>
                {isPhone && <SheetOverlay />}
                <DialogPrimitive.Content ref={bodyRef} className="mg-u-panel" aria-modal={isPhone || undefined} aria-describedby={undefined}
                    onOpenAutoFocus={(event) => { event.preventDefault(); focusStart(); }} onCloseAutoFocus={returnFocus}
                    onInteractOutside={keepOpenOutside} onEscapeKeyDown={handleEscape}>
                    <PanelHead user={user} isSelf={isSelf} />
                    {isEditing
                        ? <UserProfileForm key={user.id} user={user} sites={sites} onHasChanges={onHasChanges} onSaved={onSaved} onCancel={() => onEditingChange(false)} />
                        : <PanelOverview user={user} isSelf={isSelf} access={access} onEdit={() => onEditingChange(true)} {...actions} />}
                    <DialogPrimitive.Close className="res-icon-btn mg-u-panel-close" aria-label="Tutup detail"><X aria-hidden="true" /></DialogPrimitive.Close>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}

function PanelHead({ user, isSelf }: { user: User; isSelf: boolean }) {
    const isOnline = useIsUserOnline(user.id);
    const { text, isNever } = describeLastLogin(user.lastActiveAt);
    const isActive = isActiveUser(user);
    return (
        <div className="mg-u-panel-head">
            <DashAvatar name={user.fullName || '?'} />
            <div className="min-w-0">
                <DialogPrimitive.Title tabIndex={-1}>{user.fullName}</DialogPrimitive.Title>
                <small>{user.employeeId ? `NIK ${user.employeeId}` : 'Tanpa NIK'} · {user.site?.code ?? 'Tanpa site'}</small>
                <span className="mg-u-panel-tags">
                    {isSelf && <span className="mg-u-tag">Kamu</span>}
                    <span className={isActive ? 'mg-u-tag is-ok' : 'mg-u-tag-off'}>{isActive ? 'Aktif' : 'Nonaktif'}</span>
                    {isOnline
                        ? <span className="mg-u-tag is-ok">Online</span>
                        : <span className="mg-u-tag">{isNever ? 'Belum pernah login' : `Login ${text.toLowerCase()}`}</span>}
                </span>
            </div>
        </div>
    );
}

interface PanelOverviewProps extends PanelActions {
    user: User;
    isSelf: boolean;
    access?: RowAccessControls;
    onEdit: () => void;
}

function PanelOverview({ user, isSelf, access, onEdit, onResetPassword, onSetActive, onDelete }: PanelOverviewProps) {
    const isActive = isActiveUser(user);
    return (
        <>
            <div className="mg-u-panel-quick">
                <Button variant="soft" onClick={() => onResetPassword(user)}><KeyRound aria-hidden="true" />Reset password</Button>
                {/* Your own account: one click here would lock you out. */}
                {access && !isSelf && <Button variant="soft" onClick={() => onSetActive(user, !isActive)}><Power aria-hidden="true" />{isActive ? 'Nonaktifkan' : 'Aktifkan'}</Button>}
            </div>
            <div className="mg-u-panel-body">
                <AccessSection user={user} isSelf={isSelf} access={access} />
                <ProfileSection user={user} onEdit={access && onEdit} />
                {access && (
                    <section aria-labelledby="user-panel-more">
                        <h3 id="user-panel-more" className="mg-u-panel-h">Lainnya</h3>
                        <div className="mg-u-panel-more">
                            <Link className="mg-u-link" to={`${ROUTES.ADMIN.AUDIT_LOGS}?entityId=${user.id}`}>Riwayat perubahan di Audit Logs</Link>
                            {!isSelf && onDelete && <button type="button" className="mg-u-link is-danger" onClick={() => onDelete(user)}>Hapus permanen…</button>}
                        </div>
                    </section>
                )}
            </div>
        </>
    );
}

function AccessSection({ user, isSelf, access }: { user: User; isSelf: boolean; access?: RowAccessControls }) {
    const preset = access?.presets.find(({ id }) => id === user.appliedPresetId);
    const isMismatch = preset !== undefined && !presetsForRole(user.role, access?.presets).includes(preset);
    const pages = pagesOf(preset);
    const isSaving = access?.savingIds.has(user.id) ?? false;
    return (
        <section aria-labelledby="user-panel-access">
            <h3 id="user-panel-access" className="mg-u-panel-h">Akses</h3>
            <div className="mg-u-panel-access">
                <span>Role</span>
                <div>{access
                    ? <RolePicker user={user} presets={access.presets} isSelf={isSelf} isSaving={isSaving} selectedCount={0} onChange={(role) => access.onChangeRole(user, role)} />
                    : getRoleLabel(user.role)}</div>
                <span>Preset</span>
                <div>{access
                    ? <PresetPicker user={user} presets={access.presets} isSaving={isSaving} selectedCount={0} onChange={(next) => access.onChangePreset(user, next)} onManagePresets={access.onManagePresets} />
                    : user.appliedPresetName ?? 'Tanpa preset'}</div>
            </div>
            {isMismatch && (
                <p className="mg-access-note is-warn">
                    <TriangleAlert aria-hidden="true" />
                    <span>Preset ini bukan untuk role {getRoleLabel(user.role)}. Pilih “{DEFAULT_PRESET_NAME[user.role]}” supaya halamannya sesuai.</span>
                </p>
            )}
            {pages.length > 0 && (
                <>
                    <p className="mg-u-panel-lead" id="user-panel-pages">Bisa membuka {pages.length} halaman:</p>
                    <ul className="mg-u-chips" aria-labelledby="user-panel-pages">{pages.map((page) => <li key={page}>{page}</li>)}</ul>
                </>
            )}
        </section>
    );
}

function ProfileSection({ user, onEdit }: { user: User; onEdit?: () => void }) {
    const signers = useEformSigners({ mode: user.eformSignerMode ?? 'AUTO', jobTitle: user.jobTitle ?? '', hasNik: Boolean(user.employeeId) });
    const rows = [
        ['Email', user.email],
        ['Telepon', user.phoneNumber],
        ['Jabatan', user.jobTitle],
        ['Departemen', user.department?.name],
        ['Site', user.site && `${user.site.code} · ${user.site.name}`],
        ['TTD E-Form', signers.result],
    ] as const;
    return (
        <section aria-labelledby="user-panel-profile">
            <div className="mg-u-panel-h">
                <h3 id="user-panel-profile">Profil</h3>
                {onEdit && <button type="button" className="mg-u-link" onClick={onEdit} aria-label="Edit profil">Edit</button>}
            </div>
            <dl className="mg-u-panel-kv">
                {rows.map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd className={cn(!value && 'res-muted')}>{value || 'Belum diisi'}</dd></div>
                ))}
            </dl>
        </section>
    );
}

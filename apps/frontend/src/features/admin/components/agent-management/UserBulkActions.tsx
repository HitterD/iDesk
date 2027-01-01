import { useMemo } from 'react';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { Site, User } from '@/types/admin.types';
import { BulkActionBar } from './BulkActionBar';
import { BulkActionDialog } from './BulkActionDialog';
import { SelectedUsersDialog } from './SelectedUsersDialog';
import type { BulkAction, BulkChange } from './bulk-plan';
import type { UserSelection } from './useUserSelection';

/** The open dialog: the selection list, or an action for the checked users (`isSelection`) or for one row. */
export type BulkDialog =
    | { kind: 'list' }
    | { kind: 'action'; action: BulkAction; users: readonly User[]; isSelection: boolean };

interface UserBulkActionsProps {
    selection: UserSelection;
    visibleUsers: readonly User[];
    currentUserId: string | undefined;
    presets: readonly PermissionPreset[];
    sites: readonly Site[];
    dialog: BulkDialog | null;
    onDialogChange: (dialog: BulkDialog | null) => void;
    isSaving: boolean;
    onExport: (users: readonly User[]) => void;
    /** Resolves to the users whose change was not saved. */
    onRun: (change: BulkChange, users: readonly User[]) => Promise<User[]>;
}

/** Bar for the checked users plus the dialogs it opens; the row menu opens the same dialogs for one user. */
export function UserBulkActions({ selection, visibleUsers, currentUserId, presets, sites, dialog, onDialogChange, isSaving, onExport, onRun }: UserBulkActionsProps) {
    const visibleIds = useMemo(() => new Set(visibleUsers.map((user) => user.id)), [visibleUsers]);
    const close = () => onDialogChange(null);

    const confirm = async (change: BulkChange, users: readonly User[], isSelection: boolean) => {
        const failed = await onRun(change, users);
        close();
        // Whoever was not saved stays checked, so the same action can simply be repeated.
        if (isSelection) selection.keepOnly(failed);
        else if (change.action === 'delete' && failed.length === 0) users.forEach((user) => selection.remove(user.id));
    };

    return (
        <>
            <BulkActionBar users={selection.users} visibleIds={visibleIds}
                onAction={(action) => onDialogChange({ kind: 'action', action, users: selection.users, isSelection: true })}
                onExport={() => onExport(selection.users)} onShowList={() => onDialogChange({ kind: 'list' })} onClear={selection.clear} />
            {dialog?.kind === 'list' && selection.users.length > 0 && (
                <SelectedUsersDialog users={selection.users} visibleIds={visibleIds} onRemove={selection.remove}
                    onClear={() => { selection.clear(); close(); }} onClose={close} />
            )}
            {dialog?.kind === 'action' && (
                <BulkActionDialog key={dialog.action} action={dialog.action} users={dialog.users} currentUserId={currentUserId} presets={presets} sites={sites}
                    isSaving={isSaving} onConfirm={(change, users) => void confirm(change, users, dialog.isSelection)}
                    onDeactivateInstead={() => onDialogChange({ ...dialog, action: 'deactivate' })} onClose={close} />
            )}
        </>
    );
}

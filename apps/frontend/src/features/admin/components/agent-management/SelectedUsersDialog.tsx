import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { User } from '@/types/admin.types';
import { personLine } from './agent-utils';

interface SelectedUsersDialogProps {
    users: readonly User[];
    visibleIds: ReadonlySet<string>;
    onRemove: (id: string) => void;
    onClear: () => void;
    onClose: () => void;
}

/** Everyone in the selection, including people who are not on the page that is open. */
export function SelectedUsersDialog({ users, visibleIds, onRemove, onClear, onClose }: SelectedUsersDialogProps) {
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent aria-modal="true" className="mg-u-dlg">
                <div className="grid gap-1 pr-8">
                    <DialogTitle className="leading-snug">{users.length} user dipilih</DialogTitle>
                    <DialogDescription>Pilihan tetap tersimpan saat kamu mencari atau pindah halaman.</DialogDescription>
                </div>
                <ul className="mg-u-names" aria-label="User yang dipilih" tabIndex={0}>
                    {users.map((user) => (
                        <li key={user.id}>
                            <span>{personLine(user)}{!visibleIds.has(user.id) && <span className="mg-access-tag">Tidak tampil</span>}</span>
                            <button type="button" className="mg-u-unpick" onClick={() => onRemove(user.id)} aria-label={`Keluarkan ${user.fullName}`}>Keluarkan</button>
                        </li>
                    ))}
                </ul>
                <div className="mg-u-dlg-foot">
                    <Button variant="soft" onClick={onClear}>Kosongkan pilihan</Button>
                    <Button variant="primary" onClick={onClose}>Selesai</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

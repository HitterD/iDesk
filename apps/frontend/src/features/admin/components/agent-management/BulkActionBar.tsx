import { ChevronUp, Download, Layers, MapPin, MoreHorizontal, Power, Shield, Trash2, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { User } from '@/types/admin.types';
import { isActiveUser, type BulkAction } from './bulk-plan';

interface BulkActionBarProps {
    users: readonly User[];
    /** Rows on screen now; the rest of the selection is counted so it is never changed unseen. */
    visibleIds: ReadonlySet<string>;
    onAction: (action: BulkAction) => void;
    onExport: () => void;
    onShowList: () => void;
    onClear: () => void;
}

const PICK_ACTIONS = [
    { action: 'role', icon: Shield, label: 'Role', long: 'Ganti role' },
    { action: 'preset', icon: Layers, label: 'Preset', long: 'Ganti preset' },
    { action: 'site', icon: MapPin, label: 'Site', long: 'Pindah site' },
] as const;

/** Actions for the checked users, under the list they were checked in. */
export function BulkActionBar({ users, visibleIds, onAction, onExport, onShowList, onClear }: BulkActionBarProps) {
    if (users.length === 0) return null;
    const hidden = users.filter((user) => !visibleIds.has(user.id)).length;
    const status = users.some(isActiveUser)
        ? { action: 'deactivate', label: 'Nonaktifkan' } as const
        : { action: 'activate', label: 'Aktifkan' } as const;
    const lastItems = (
        <>
            <DropdownMenuItem onSelect={onExport}><Download aria-hidden="true" />Export {users.length} user ini</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete')}><Trash2 aria-hidden="true" />Hapus permanen…</DropdownMenuItem>
        </>
    );

    return (
        <section className="mg-u-bulk" aria-label="Aksi untuk user yang dipilih">
            <strong role="status">{users.length} dipilih</strong>
            <button type="button" className="mg-u-bulk-btn is-link" onClick={onShowList} aria-haspopup="dialog">
                {hidden > 0 ? `${hidden} tidak tampil di sini` : 'Lihat daftar'}
            </button>
            <span className="mg-u-bulk-space" />
            <span className="mg-u-bulk-wide">
                {PICK_ACTIONS.map(({ action, icon: Icon, label }) => (
                    <button key={action} type="button" className="mg-u-bulk-btn" onClick={() => onAction(action)}><Icon aria-hidden="true" />{label}</button>
                ))}
                <span className="mg-u-bulk-sep" aria-hidden="true" />
                <button type="button" className="mg-u-bulk-btn" onClick={() => onAction(status.action)}><Power aria-hidden="true" />{status.label}</button>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" className="mg-u-bulk-btn is-icon" aria-label="Aksi massal lain" title="Aksi massal lain"><MoreHorizontal aria-hidden="true" /></button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="end">{lastItems}</DropdownMenuContent>
                </DropdownMenu>
            </span>
            <span className="mg-u-bulk-narrow">
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" className="mg-u-bulk-btn is-solid">Aksi<ChevronUp aria-hidden="true" /></button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="end">
                        {PICK_ACTIONS.map(({ action, icon: Icon, long }) => (
                            <DropdownMenuItem key={action} onSelect={() => onAction(action)}><Icon aria-hidden="true" />{long}</DropdownMenuItem>
                        ))}
                        <DropdownMenuItem onSelect={() => onAction(status.action)}><Power aria-hidden="true" />{status.label}</DropdownMenuItem>
                        {lastItems}
                    </DropdownMenuContent>
                </DropdownMenu>
            </span>
            <button type="button" className="mg-u-bulk-btn is-icon" onClick={onClear} aria-label="Batal pilih" title="Batal pilih"><X aria-hidden="true" /></button>
        </section>
    );
}

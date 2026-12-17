import { EyeOff } from 'lucide-react';
import type { HardwareCatalog } from '@/features/hardware-request/types';
import { FlowDialog } from '@/features/ticket-board/components/request-flow/dialogs/FlowDialog';
import { categoryLabel } from '../../rules';

interface DeleteDialogProps {
    item: HardwareCatalog;
    onClose: () => void;
    onDelete: (item: HardwareCatalog) => Promise<unknown>;
    /** Offered for an item still shown in the form: hiding keeps it for later. */
    onHide: (item: HardwareCatalog) => void;
}

/** Deleting takes the item out of the catalog for good; hiding is the softer choice and is offered first. */
export function DeleteDialog({ item, onClose, onDelete, onHide }: DeleteDialogProps) {
    return (
        <FlowDialog open danger onClose={onClose} title={`Hapus ${item.name} dari katalog?`} submitLabel="Hapus barang" canSubmit onSubmit={() => onDelete(item)}
            intro="Barang yang dihapus tidak bisa dipilih lagi di permintaan baru. Permintaan yang sudah ada tidak berubah.">
            <dl className="ad-facts">
                <div><dt>Kode</dt><dd className="da-mono">{item.code}</dd></div>
                <div><dt>Kategori</dt><dd>{categoryLabel(item.category)}</dd></div>
                <div><dt>Di form</dt><dd>{item.active ? 'Tampil' : 'Sudah disembunyikan'}</dd></div>
            </dl>
            {item.active && (
                <div className="ad-alt">
                    <span>Mungkin dipakai lagi nanti? Sembunyikan saja dari form, datanya tetap tersimpan.</span>
                    <button type="button" className="req-btn" onClick={() => { onHide(item); onClose(); }}><EyeOff aria-hidden="true" />Sembunyikan saja</button>
                </div>
            )}
        </FlowDialog>
    );
}

import { useState } from 'react';
import { FlowDialog } from '@/features/ticket-board/components/request-flow/dialogs/FlowDialog';
import { CATALOG_CATEGORIES, catalogCode, catalogErrorMap, catalogErrors, type CatalogDraft } from '../rules';
import { CatalogPreview } from './catalog/CatalogPreview';
import { FieldEditor } from './catalog/FieldEditor';

interface CatalogEditDialogProps {
    open: boolean;
    onClose: () => void;
    initial: CatalogDraft;
    editingId?: string;
    existing: Array<{ id: string; code: string }>;
    onSubmit: (draft: CatalogDraft) => Promise<unknown>;
}

const Err = ({ text }: { text?: string }) => (text ? <small className="ce-err">{text}</small> : null);

/** Add or change one catalog item: what it is, whether the form shows it, and the extra questions it asks, with a live preview. */
export function CatalogEditDialog({ open, onClose, initial, editingId, existing, onSubmit }: CatalogEditDialogProps) {
    const [draft, setDraft] = useState<CatalogDraft>(initial);
    const [codeTouched, setCodeTouched] = useState(Boolean(editingId));
    const [tried, setTried] = useState(false);
    const set = (change: Partial<CatalogDraft>) => setDraft((current) => ({ ...current, ...change }));
    const map = catalogErrorMap(draft, existing, editingId);
    const shown = tried ? map : { fields: [] };
    const setName = (name: string) => set(codeTouched ? { name } : { name, code: catalogCode(name) });

    const submit = async () => {
        setTried(true);
        if (catalogErrors(draft, existing, editingId).length > 0) throw new Error('Belum bisa disimpan. Perbaiki isian yang ditandai merah.');
        await onSubmit({ ...draft, code: draft.code.trim(), name: draft.name.trim() });
    };

    return (
        <FlowDialog open={open} onClose={onClose} title={editingId ? `Ubah ${initial.name}` : 'Tambah barang ke katalog'}
            intro="Barang di katalog bisa dipilih pemohon di form permintaan hardware." submitLabel={editingId ? 'Simpan perubahan' : 'Tambah ke katalog'}
            canSubmit={!tried || catalogErrors(draft, existing, editingId).length === 0} onSubmit={submit}>
            <div className="ce-grid">
                <div className="ce-form">
                    <section className="ce-sec" aria-label="Data barang">
                        <h3>Data barang</h3>
                        <label className="req-dialog__field"><span>Nama barang *</span><input aria-label="Nama barang" aria-invalid={Boolean(shown.name)} value={draft.name} placeholder="Contoh: Laptop Standar" onChange={(e) => setName(e.target.value)} /><Err text={shown.name} /></label>
                        <div className="req-dialog__row">
                            <label className="req-dialog__field"><span>Kode *</span>
                                <input aria-label="Kode" aria-invalid={Boolean(shown.code)} className="font-mono" value={draft.code} onChange={(e) => { setCodeTouched(true); set({ code: catalogCode(e.target.value) }); }} />
                                {shown.code ? <Err text={shown.code} /> : <small className="req-dialog__hint">{codeTouched ? 'Huruf besar, harus unik' : 'Dibuat dari nama, boleh diganti'}</small>}
                            </label>
                            <label className="req-dialog__field"><span>Kategori</span>
                                <select aria-label="Kategori" value={draft.category} onChange={(e) => set({ category: e.target.value })}>{CATALOG_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                            </label>
                        </div>
                        <label className="req-dialog__field"><span>Spesifikasi singkat</span><input aria-label="Spesifikasi singkat" value={draft.spec} placeholder="Contoh: Core i5, RAM 16 GB, SSD 512 GB" onChange={(e) => set({ spec: e.target.value })} /></label>
                    </section>
                    <section className="ce-sec" aria-label="Tampil di form">
                        <h3>Tampil di form</h3>
                        <div className="req-dialog__row">
                            <label className="req-dialog__check"><input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /><span>Tampilkan di form permintaan</span></label>
                            <label className="req-dialog__field"><span>Urutan tampil</span><input aria-label="Urutan tampil" type="number" min={0} value={draft.displayOrder} onChange={(e) => set({ displayOrder: Number(e.target.value) })} /><small className="req-dialog__hint">Angka kecil tampil lebih dulu</small></label>
                        </div>
                    </section>
                    <section className="ce-sec" aria-label="Isian tambahan">
                        <h3>Isian tambahan <small>pertanyaan saat barang ini dipilih</small></h3>
                        <FieldEditor fields={draft.fields} errors={shown.fields} onChange={(fields) => set({ fields })} />
                    </section>
                </div>
                <CatalogPreview draft={draft} />
            </div>
        </FlowDialog>
    );
}

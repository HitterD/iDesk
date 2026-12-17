import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CatalogApi } from '@/features/hardware-request/api/catalog.api';
import type { HardwareCatalog } from '@/features/hardware-request/types';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { CheckCircle2, EyeOff, LayoutGrid, Package, Plus, Search, X } from 'lucide-react';
import { Kpi } from '../Kpi';
import { CatalogEditDialog } from './CatalogEditDialog';
import { CatalogRow, specOf } from './catalog/CatalogRow';
import { categoryLabel, type CatalogDraft } from '../rules';

const ORDER_STEP = 10;
const CATALOG_STALE_MS = 60_000;
const KEY = ['devices-access', 'catalog'] as const;
type StatusFilter = '' | 'true' | 'false';

const toDraft = (item: HardwareCatalog): CatalogDraft => ({
    code: item.code, name: item.name, category: item.category, spec: specOf(item),
    active: item.active, displayOrder: item.displayOrder, fields: ((item.requiredFields ?? []) as CatalogDraft['fields']).map((f) => ({ ...f })),
});
const toPayload = (draft: CatalogDraft) => ({
    code: draft.code, name: draft.name, category: draft.category as HardwareCatalog['category'], active: draft.active, displayOrder: draft.displayOrder,
    defaultSpecs: draft.spec ? { spec: draft.spec } : {}, requiredFields: draft.fields,
});

function useCatalog() {
    const client = useQueryClient();
    const list = useQuery({ queryKey: KEY, queryFn: () => CatalogApi.list({ includeInactive: true }), staleTime: CATALOG_STALE_MS });
    const refresh = () => { void client.invalidateQueries({ queryKey: ['catalog'] }); void client.invalidateQueries({ queryKey: KEY }); };
    const remove = useMutation({ mutationFn: CatalogApi.remove, onSuccess: refresh, onError: (err) => toast.error(getApiErrorMessage(err, 'Gagal menghapus barang')) });
    const toggle = useMutation({
        mutationFn: ({ item }: { item: HardwareCatalog }) => CatalogApi.update(item.id, { active: !item.active }),
        onSuccess: (_d, { item }) => { refresh(); toast.success(item.active ? `${item.name} disembunyikan dari form` : `${item.name} sekarang tampil di form`); },
        onError: (err) => toast.error(getApiErrorMessage(err, 'Gagal mengubah')),
    });
    const save = useMutation({
        mutationFn: ({ id, draft }: { id?: string; draft: CatalogDraft }) => (id ? CatalogApi.update(id, toPayload(draft)) : CatalogApi.create(toPayload(draft))),
        onSuccess: (_d, { id, draft }) => { refresh(); toast.success(id ? `${draft.name} disimpan` : `${draft.name} ditambahkan ke katalog`); },
    });
    return { ...list, items: list.data ?? [], remove, toggle, save };
}

function matches(item: HardwareCatalog, query: string, category: string, status: StatusFilter): boolean {
    const q = query.trim().toLowerCase();
    return (!category || item.category === category) && (status === '' || String(item.active) === status) && (!q || `${item.code} ${item.name}`.toLowerCase().includes(q));
}

/** "Katalog Hardware": every item (also the ones hidden from the form), with visibility, order and the fields it asks for. */
export function CatalogTab() {
    const c = useCatalog();
    const { items } = c;
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('');
    const [status, setStatus] = useState<StatusFilter>('');
    const [editing, setEditing] = useState<{ item?: HardwareCatalog } | null>(null);
    const [deleting, setDeleting] = useState<HardwareCatalog | null>(null);
    const categories = [...new Set(items.map((i) => i.category))].sort();
    const shown = items.filter((i) => matches(i, query, category, status)).sort((a, b) => a.displayOrder - b.displayOrder);
    const hidden = items.filter((i) => !i.active).length;
    const filtered = Boolean(query || category || status);
    const clear = () => { setQuery(''); setCategory(''); setStatus(''); };
    const nextOrder = items.reduce((max, i) => Math.max(max, i.displayOrder), 0) + ORDER_STEP;
    const blank: CatalogDraft = { code: '', name: '', category: 'LAPTOP', spec: '', active: true, displayOrder: nextOrder, fields: [] };
    const toggleStatus = (value: StatusFilter) => setStatus((s) => (s === value ? '' : value));

    return (
        <div>
            <div className="da-kpis">
                <Kpi icon={Package} tone="neutral" label="Total barang" value={items.length} active={!filtered} onClick={clear} />
                <Kpi icon={CheckCircle2} tone="green" label="Tampil di form" value={items.length - hidden} active={status === 'true'} onClick={() => toggleStatus('true')} />
                <Kpi icon={EyeOff} tone="neutral" label="Disembunyikan" value={hidden} active={status === 'false'} onClick={() => toggleStatus('false')} />
                <Kpi icon={LayoutGrid} tone="navy" label="Kategori terisi" value={categories.length} />
            </div>
            <div className="da-filters">
                <label className="da-field"><Search aria-hidden="true" /><input aria-label="Cari barang" placeholder="Cari kode atau nama barang" value={query} onChange={(e) => setQuery(e.target.value)} />
                    {query && <button type="button" className="da-field__x" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X aria-hidden="true" /></button>}
                </label>
                <select aria-label="Filter kategori" value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">Semua kategori</option>
                    {categories.map((value) => <option key={value} value={value}>{categoryLabel(value)}</option>)}
                </select>
                <select aria-label="Filter status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                    <option value="">Semua status</option><option value="true">Tampil di form</option><option value="false">Disembunyikan</option>
                </select>
                <button type="button" className="req-btn req-btn--primary req-btn--navy" onClick={() => setEditing({})}><Plus aria-hidden="true" />Tambah barang</button>
            </div>
            {c.isError && <p role="alert" className="da-alert">Gagal memuat katalog. <button type="button" className="req-btn" onClick={() => void c.refetch()}>Coba lagi</button></p>}
            <div className="da-card da-ctable">
                <div className="da-crow da-crow--head" aria-hidden="true"><span>Urutan</span><span>Kode</span><span>Nama barang</span><span>Kategori</span><span>Isian tambahan</span><span>Tampil di form</span><span /></div>
                {c.isLoading && <p aria-busy="true" className="da-muted da-cpad">Memuat…</p>}
                <CatalogEmpty show={!c.isLoading && !c.isError && shown.length === 0} filtered={filtered} onClear={clear} onAdd={() => setEditing({})} />
                <ul className="da-crows">
                    {shown.map((item) => (
                        <CatalogRow key={item.id} item={item} switching={c.toggle.isPending && c.toggle.variables?.item.id === item.id}
                            onToggle={(i) => c.toggle.mutate({ item: i })} onEdit={(i) => setEditing({ item: i })} onDelete={setDeleting} />
                    ))}
                </ul>
                {filtered && shown.length > 0 && <p className="da-shown">Menampilkan {shown.length} dari {items.length} barang</p>}
            </div>
            <ConfirmationDialog isOpen={Boolean(deleting)} title="Hapus barang dari katalog?"
                description={`${deleting?.name ?? ''} tidak akan tersedia untuk pengajuan baru.`}
                variant="destructive" appearance="ticket" confirmText="Hapus barang" cancelText="Batal"
                isLoading={c.remove.isPending} onCancel={() => setDeleting(null)}
                onConfirm={() => { if (deleting) c.remove.mutate(deleting.id, { onSuccess: () => { setDeleting(null); toast.success(`${deleting.name} dihapus dari katalog`); } }); }} />
            {editing && (
                <CatalogEditDialog
                    open onClose={() => setEditing(null)} initial={editing.item ? toDraft(editing.item) : blank} editingId={editing.item?.id}
                    existing={items.map((i) => ({ id: i.id, code: i.code }))}
                    onSubmit={(draft) => c.save.mutateAsync({ id: editing.item?.id, draft })}
                />
            )}
        </div>
    );
}

function CatalogEmpty({ show, filtered, onClear, onAdd }: { show: boolean; filtered: boolean; onClear: () => void; onAdd: () => void }) {
    if (!show) return null;
    return filtered
        ? <div className="da-empty" role="status"><p>Tidak ada barang yang cocok dengan filter ini.</p><button type="button" className="req-btn" onClick={onClear}>Hapus filter</button></div>
        : <div className="da-empty" role="status"><p>Katalog masih kosong. Barang yang ditambahkan di sini bisa dipilih di form permintaan hardware.</p><button type="button" className="req-btn" onClick={onAdd}>Tambah barang pertama</button></div>;
}

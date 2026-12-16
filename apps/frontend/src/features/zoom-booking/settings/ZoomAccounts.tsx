import React, { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SetEmpty, SetGroup, SetStatus, SetTable, SetTd, SetTr } from '@/features/settings/components/SettingsLayout';
import { useAllZoomAccounts, useCreateZoomAccount, useUpdateZoomAccount } from '../hooks';
import type { ZoomAccount } from '../types';
import { ACCOUNT_PALETTE } from '../utils/accountColors';

type Draft = { name: string; email: string; colorHex: string };
const errText = (e: unknown, f: string) => (e as { response?: { data?: { message?: string } } }).response?.data?.message || f;

const Swatches: React.FC<{ value: string; onChange: (c: string) => void; label: string }> = ({ value, onChange, label }) => (
    <span className="tm-pickers" role="radiogroup" aria-label={label}>
        {ACCOUNT_PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className="tm-pick" style={{ ['--c' as string]: c }} onClick={() => onChange(c)}>
                <span className="tm-swatch" />
            </button>
        ))}
    </span>
);

const EditRow: React.FC<{ draft: Draft; onChange: (d: Draft) => void; onSave: () => void; onCancel: () => void; saving: boolean; isNew?: boolean }> = ({ draft, onChange, onSave, onCancel, saving, isNew }) => (
    <SetTr>
        <SetTd label="Nama" main><input className="mg-input" aria-label="Nama akun" value={draft.name} placeholder="Zoom 1" onChange={(e) => onChange({ ...draft, name: e.target.value })} /></SetTd>
        <SetTd label="Email"><input className="mg-input" type="email" aria-label="Email akun" value={draft.email} placeholder="zoom1@kapalapi.co.id" onChange={(e) => onChange({ ...draft, email: e.target.value })} /></SetTd>
        <SetTd label="Warna"><Swatches label="Warna akun" value={draft.colorHex} onChange={(colorHex) => onChange({ ...draft, colorHex })} /></SetTd>
        <SetTd end>
            <Button variant="subtle" size="sm" onClick={onCancel}>Batal</Button>
            <Button variant="primary" size="sm" onClick={onSave} loading={saving} disabled={!draft.name.trim() || !draft.email.trim()}>{isNew ? 'Tambah' : 'Simpan'}</Button>
        </SetTd>
    </SetTr>
);

export const ZoomAccounts: React.FC = () => {
    const { data: accounts = [], isLoading } = useAllZoomAccounts();
    const create = useCreateZoomAccount();
    const update = useUpdateZoomAccount();
    const [editId, setEditId] = useState<string | null>(null);
    const [draft, setDraft] = useState<Draft>({ name: '', email: '', colorHex: ACCOUNT_PALETTE[0] });

    const startEdit = (a: ZoomAccount | null) => { setEditId(a ? a.id : 'new'); setDraft(a ? { name: a.name, email: a.email, colorHex: a.colorHex } : { name: '', email: '', colorHex: ACCOUNT_PALETTE[accounts.length % ACCOUNT_PALETTE.length] }); };
    const save = async () => {
        try {
            if (editId === 'new') await create.mutateAsync(draft);
            else if (editId) await update.mutateAsync({ id: editId, data: draft });
            toast.success(editId === 'new' ? 'Akun Zoom ditambahkan' : 'Akun Zoom diperbarui');
            setEditId(null);
        } catch (e) { toast.error(errText(e, 'Gagal menyimpan akun')); }
    };
    const busy = create.isPending || update.isPending;

    return (
        <SetGroup flush title="Akun Zoom" sub="Dipakai bergiliran saat orang memesan meeting."
            actions={editId === null && <Button variant="soft" size="sm" onClick={() => startEdit(null)}>Tambah akun</Button>}>
            {isLoading ? <SetEmpty>Memuat akun…</SetEmpty> : (
                <SetTable cols="minmax(160px,1.2fr) minmax(200px,1.4fr) minmax(150px,1fr) 150px" head={['Nama', 'Email', 'Status', '']} label="Akun Zoom">
                    {editId === 'new' && <EditRow isNew draft={draft} onChange={setDraft} onSave={save} onCancel={() => setEditId(null)} saving={busy} />}
                    {accounts.map((a) => editId === a.id ? (
                        <EditRow key={a.id} draft={draft} onChange={setDraft} onSave={save} onCancel={() => setEditId(null)} saving={busy} />
                    ) : (
                        <SetTr key={a.id} muted={!a.isActive}>
                            <SetTd label="Nama" main><span className="tm-name" style={{ ['--c' as string]: a.colorHex }}><span className="dash-pdot" />{a.name}</span></SetTd>
                            <SetTd label="Email">{a.email}</SetTd>
                            <SetTd label="Status"><SetStatus tone={a.isActive ? 'green' : 'gray'}>{a.isActive ? 'Aktif' : 'Nonaktif'}</SetStatus></SetTd>
                            <SetTd end><Button variant="subtle" size="sm" onClick={() => startEdit(a)} disabled={editId !== null}>Ubah</Button></SetTd>
                        </SetTr>
                    ))}
                    {accounts.length === 0 && editId !== 'new' && <SetEmpty>Belum ada akun Zoom.</SetEmpty>}
                </SetTable>
            )}
        </SetGroup>
    );
};

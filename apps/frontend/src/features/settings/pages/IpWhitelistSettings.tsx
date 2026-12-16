import React, { useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { SetHead } from '../components/SettingsParts';
import { SetEmpty, SetGroup, SetLine, SetStatus, SetTable, SetTd, SetTr } from '../components/SettingsLayout';
import { IpRuleDialog } from '../ip-whitelist/IpRuleDialog';
import type { IpWhitelistEntry } from '../ip-whitelist/ipModel';
import { isExpired, scopeLabel, typeOf } from '../ip-whitelist/ipModel';
import { testIp, useIpWhitelist } from '../ip-whitelist/useIpWhitelist';

const IpTester: React.FC = () => {
    const [ip, setIp] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ allowed: boolean; matchedRule?: string } | null>(null);
    const run = async () => { setBusy(true); setResult(await testIp(ip.trim())); setBusy(false); };
    return (
        <SetLine label="Cek alamat" htmlFor="ip-test" sub="Apakah alamat ini boleh masuk?"
            hint={result && <SetStatus tone={result.allowed ? 'green' : 'red'}>{result.allowed ? `Diizinkan oleh ${result.matchedRule}` : 'Tidak ada aturan yang cocok, akses ditolak'}</SetStatus>}>
            <form className="set-input-row" onSubmit={(e) => { e.preventDefault(); void run(); }}>
                <input id="ip-test" className="mg-input font-mono" value={ip} placeholder="192.168.1.100" onChange={(e) => { setIp(e.target.value); setResult(null); }} />
                <Button type="submit" variant="soft" disabled={!ip.trim()} loading={busy}>Cek</Button>
            </form>
        </SetLine>
    );
};

interface RowProps { e: IpWhitelistEntry; onEdit: () => void; onDelete: () => void; onToggle: (v: boolean) => void }
const RuleRow: React.FC<RowProps> = ({ e, onEdit, onDelete, onToggle }) => (
    <SetTr muted={!e.isActive || isExpired(e)}>
        <SetTd label="Nama" main>
            <span className="set-two"><span>{e.name}</span>{e.description && <small>{e.description}</small>}</span>
        </SetTd>
        <SetTd label="Alamat"><span className="set-two"><span className="set-mono">{e.ipAddress}</span><small>{typeOf(e.type).label}</small></span></SetTd>
        <SetTd label="Berlaku untuk">{scopeLabel(e.scope)}</SetTd>
        <SetTd label="Dipakai" className="tabular-nums">
            <span className="set-two">
                <span>{e.hitCount.toLocaleString('id-ID')}×</span>
                {isExpired(e) ? <small>Sudah berakhir</small> : e.expiresAt && <small>s.d. {new Date(e.expiresAt).toLocaleDateString('id-ID')}</small>}
            </span>
        </SetTd>
        <SetTd label="Aktif"><MgSwitch checked={e.isActive} onChange={onToggle} label={`Aktifkan ${e.name}`} /></SetTd>
        <SetTd end>
            <button type="button" className="res-icon-btn" aria-label={`Ubah ${e.name}`} onClick={onEdit}><Pencil /></button>
            <button type="button" className="res-icon-btn" aria-label={`Hapus ${e.name}`} onClick={onDelete}><Trash2 /></button>
        </SetTd>
    </SetTr>
);

/** Mirrors the server check: no active rule means open; active rules that all expired block everyone. */
function accessMode(entries: IpWhitelistEntry[]): string {
    const active = entries.filter((e) => e.isActive);
    const live = active.filter((e) => !isExpired(e));
    if (active.length === 0) return 'Terbuka: belum ada aturan aktif, semua alamat diizinkan.';
    if (live.length === 0) return 'Semua aturan aktif sudah berakhir, jadi saat ini semua akses ditolak.';
    return `Dibatasi: ${live.length} aturan berlaku${active.length > live.length ? `, ${active.length - live.length} sudah berakhir` : ''}.`;
}

export const IpWhitelistSettings: React.FC = () => {
    const ip = useIpWhitelist();
    const [editing, setEditing] = useState<IpWhitelistEntry | null>(null);
    const [open, setOpen] = useState(false);
    const [toDelete, setToDelete] = useState<IpWhitelistEntry | null>(null);
    const openDialog = (e: IpWhitelistEntry | null) => { setEditing(e); setOpen(true); };
    const mode = accessMode(ip.entries);

    return (
        <div>
            <SetHead title="IP Whitelist" sub="Batasi akses agent dan admin hanya dari jaringan tertentu."
                actions={<Button variant="primary" onClick={() => openDialog(null)}><Plus className="h-4 w-4" />Tambah aturan</Button>} />
            <SetGroup title="Status" sub={mode}>
                <IpTester />
            </SetGroup>
            <SetGroup flush title="Aturan" sub="Alamat cocok dengan salah satu aturan aktif berarti boleh masuk."
                actions={<Button variant="subtle" size="sm" onClick={() => ip.refetch()} loading={ip.isFetching}><RefreshCw className="h-3.5 w-3.5" />Muat ulang</Button>}>
                {ip.isLoading ? <SetEmpty>Memuat aturan…</SetEmpty> : ip.entries.length === 0 ? (
                    <SetEmpty action={<Button variant="soft" size="sm" onClick={() => openDialog(null)}>Tambah aturan</Button>}>Belum ada aturan. Semua alamat IP diizinkan.</SetEmpty>
                ) : (
                    <SetTable cols="minmax(170px,1.5fr) minmax(170px,1.3fr) 110px 110px 56px 76px" label="Aturan IP whitelist"
                        head={['Nama', 'Alamat', 'Berlaku untuk', 'Dipakai', 'Aktif', '']}>
                        {ip.entries.map((e) => (
                            <RuleRow key={e.id} e={e} onEdit={() => openDialog(e)} onDelete={() => setToDelete(e)}
                                onToggle={(isActive) => ip.toggle.mutate({ id: e.id, isActive })} />
                        ))}
                    </SetTable>
                )}
            </SetGroup>
            <IpRuleDialog open={open} entry={editing} saving={ip.save.isPending} onClose={() => setOpen(false)}
                onSave={(draft) => ip.save.mutate({ id: editing?.id, draft }, { onSuccess: () => setOpen(false) })} />
            <ConfirmDialog isOpen={toDelete !== null} onClose={() => setToDelete(null)} variant="danger" confirmText="Hapus"
                title="Hapus aturan IP?" message={`Akses dari ${toDelete?.ipAddress ?? ''} tidak lagi diizinkan lewat aturan "${toDelete?.name ?? ''}".`}
                onConfirm={() => { if (toDelete) ip.remove.mutate(toDelete.id); setToDelete(null); }} />
        </div>
    );
};

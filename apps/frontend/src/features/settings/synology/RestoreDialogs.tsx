import React, { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SetEmpty, SetSeg, SetTable, SetTd, SetTr } from '@/features/settings/components/SettingsLayout';
import { formatBytes } from '@/features/settings/storage/storageModel';
import type { BackupConfig, BackupHistory } from './synologyModel';
import { typeLabel } from './synologyModel';
import type { RestoreSource, useRestore } from './useSynology';

type HubTab = 'history' | 'nas' | 'upload';
const TABS: { value: HubTab; label: string }[] = [
    { value: 'history', label: 'Dari riwayat' },
    { value: 'nas', label: 'Dari NAS' },
    { value: 'upload', label: 'Unggah file' },
];

interface HubProps {
    open: boolean;
    onClose: () => void;
    history: BackupHistory[];
    configs: BackupConfig[];
    nasConfigId: string;
    onNasConfig: (id: string) => void;
    onBrowseNas: () => void;
    onPick: (s: RestoreSource) => void;
}

export const RestoreHubDialog: React.FC<HubProps> = ({ open, onClose, history, configs, nasConfigId, onNasConfig, onBrowseNas, onPick }) => {
    const [tab, setTab] = useState<HubTab>('history');
    const [file, setFile] = useState<File | null>(null);
    const ok = history.filter((h) => h.status === 'SUCCESS');
    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-xl">
                <DialogHeader>
                    <DialogTitle>Pulihkan database</DialogTitle>
                    <DialogDescription>Pilih dari mana backup diambil. Kamu masih diminta konfirmasi sebelum database ditimpa.</DialogDescription>
                </DialogHeader>
                <SetSeg label="Sumber backup" value={tab} onChange={setTab} options={TABS} />
                {tab === 'history' && (ok.length === 0 ? <SetEmpty>Belum ada backup yang berhasil.</SetEmpty> : (
                    <SetTable cols="1fr 90px 90px 72px" head={['Waktu', 'Jenis', 'Ukuran', '']} label="Backup yang bisa dipulihkan">
                        {ok.map((h) => (
                            <SetTr key={h.id}>
                                <SetTd label="Waktu" main className="tabular-nums">{new Date(h.startedAt).toLocaleString('id-ID')}</SetTd>
                                <SetTd label="Jenis">{typeLabel(h.backupType)}</SetTd>
                                <SetTd label="Ukuran" className="tabular-nums">{formatBytes(h.fileSizeBytes || 0)}</SetTd>
                                <SetTd end><Button variant="soft" size="sm" onClick={() => onPick({ kind: 'history', item: h })}>Pilih</Button></SetTd>
                            </SetTr>
                        ))}
                    </SetTable>
                ))}
                {tab === 'nas' && (
                    <div className="set-input-row">
                        <select className="mg-input" aria-label="Konfigurasi Synology" value={nasConfigId} onChange={(e) => onNasConfig(e.target.value)}>
                            {configs.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.synologyHost}:{c.synologyPort})</option>)}
                        </select>
                        <Button variant="primary" onClick={onBrowseNas} disabled={!nasConfigId}>Cari file di NAS</Button>
                    </div>
                )}
                {tab === 'upload' && (
                    <div className="set-two">
                        <input id="restore-file-upload" type="file" accept=".gz,.sql,.sql.gz" aria-label="File backup"
                            onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                        <small>File .sql.gz atau .sql, maksimal 500 MB.</small>
                        <div className="set-form-foot" style={{ padding: '12px 0 0' }}>
                            <span className="set-spacer" />
                            <Button variant="primary" disabled={!file} onClick={() => file && onPick({ kind: 'upload', file })}>Lanjut</Button>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
};

const describe = (s: RestoreSource): [string, string][] => {
    if (s.kind === 'history') return [['Sumber', 'Riwayat backup'], ['Waktu backup', new Date(s.item.startedAt).toLocaleString('id-ID')], ['Ukuran', formatBytes(s.item.fileSizeBytes || 0)]];
    if (s.kind === 'nas') return [['Sumber', 'File di NAS'], ['File', s.file.name]];
    return [['Sumber', 'File unggahan'], ['File', `${s.file.name} · ${formatBytes(s.file.size)}`]];
};

export const RestoreConfirmDialog: React.FC<{ restore: ReturnType<typeof useRestore> }> = ({ restore }) => {
    const [typed, setTyped] = useState('');
    const close = () => { setTyped(''); restore.cancel(); };
    return (
        <Dialog open={restore.source !== null} onOpenChange={(o) => !o && !restore.restoring && close()}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Timpa database dengan backup ini?</DialogTitle>
                    <DialogDescription>Semua tiket, log audit dan perubahan sesudah waktu backup akan hilang.</DialogDescription>
                </DialogHeader>
                {restore.source && (
                    <dl className="set-kv">
                        {describe(restore.source).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                    </dl>
                )}
                <label className="set-check">
                    <input type="checkbox" className="mg-check" checked={restore.snapshot} onChange={(e) => restore.setSnapshot(e.target.checked)} />
                    <span>Buat backup database sekarang dulu sebelum ditimpa (disarankan)</span>
                </label>
                <label className="set-two" htmlFor="restore-confirm">
                    <small>Ketik <b>RESTORE</b> untuk melanjutkan</small>
                    <input id="restore-confirm" className="mg-input" value={typed} placeholder="RESTORE" autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
                </label>
                <DialogFooter>
                    <Button variant="soft" onClick={close} disabled={restore.restoring}>Batal</Button>
                    <Button variant="danger-solid" disabled={typed !== 'RESTORE'} loading={restore.restoring}
                        onClick={async () => { await restore.run(); setTyped(''); }}>Pulihkan database</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

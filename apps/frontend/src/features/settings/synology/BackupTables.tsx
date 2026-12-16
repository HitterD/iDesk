import React from 'react';
import { formatDistanceToNow } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SetEmpty, SetStatus, type SetTone, SetTable, SetTd, SetTr } from '@/features/settings/components/SettingsLayout';
import { formatBytes } from '@/features/settings/storage/storageModel';
import type { BackupConfig, BackupHistory } from './synologyModel';
import { cronToTime, durationText, typeLabel } from './synologyModel';

const STATUS: Record<string, { tone: SetTone; text: string }> = {
    SUCCESS: { tone: 'green', text: 'Berhasil' },
    FAILED: { tone: 'red', text: 'Gagal' },
    RUNNING: { tone: 'blue', text: 'Berjalan' },
    CANCELLED: { tone: 'gray', text: 'Dibatalkan' },
};
export const BackupStatus: React.FC<{ status: string | null }> = ({ status }) => {
    if (!status) return <span className="text-ink-3">—</span>;
    const s = STATUS[status] ?? { tone: 'gray' as const, text: status };
    return <SetStatus tone={s.tone}>{s.text}</SetStatus>;
};

interface ConfigTableProps {
    configs: BackupConfig[];
    running: string | null;
    onRun: (id: string) => void;
    onEdit: (c: BackupConfig) => void;
    onDelete: (c: BackupConfig) => void;
}

export const ConfigTable: React.FC<ConfigTableProps> = ({ configs, running, onRun, onEdit, onDelete }) => (
    <SetTable cols="minmax(160px,1.3fr) 90px minmax(200px,1.8fr) 80px minmax(140px,1.1fr) 150px" label="Konfigurasi backup"
        head={['Nama', 'Jenis', 'Tujuan', 'Jadwal', 'Terakhir', '']}>
        {configs.map((c) => (
            <SetTr key={c.id} muted={!c.isActive}>
                <SetTd label="Nama" main>{c.name}</SetTd>
                <SetTd label="Jenis">{typeLabel(c.backupType)}</SetTd>
                <SetTd label="Tujuan">
                    <span className="set-two">
                        <span className="set-mono">{c.synologyHost}:{c.synologyPort}</span>
                        <small className="set-mono">{c.destinationFolder || '/iDesk-Backups'}</small>
                    </span>
                </SetTd>
                <SetTd label="Jadwal" className="tabular-nums">{cronToTime(c.scheduleCron) ?? (c.scheduleCron || 'Manual')}</SetTd>
                <SetTd label="Terakhir">
                    <span className="set-two">
                        <BackupStatus status={c.lastBackupStatus} />
                        {c.lastBackupAt && <small>{formatDistanceToNow(new Date(c.lastBackupAt), { addSuffix: true, locale: idLocale })}</small>}
                    </span>
                </SetTd>
                <SetTd end>
                    <Button variant="soft" size="sm" onClick={() => onRun(c.id)} loading={running === c.id}>Jalankan</Button>
                    <button type="button" className="res-icon-btn" aria-label={`Ubah ${c.name}`} onClick={() => onEdit(c)}><Pencil /></button>
                    <button type="button" className="res-icon-btn" aria-label={`Hapus ${c.name}`} onClick={() => onDelete(c)}><Trash2 /></button>
                </SetTd>
            </SetTr>
        ))}
    </SetTable>
);

export const HistoryTable: React.FC<{ history: BackupHistory[]; onRestore: (h: BackupHistory) => void }> = ({ history, onRestore }) =>
    history.length === 0 ? <SetEmpty>Belum ada riwayat backup.</SetEmpty> : (
        <SetTable cols="minmax(150px,1.3fr) 90px 110px 90px 80px 90px" label="Riwayat backup"
            head={['Mulai', 'Jenis', 'Status', 'Ukuran', 'Durasi', '']}>
            {history.map((h) => (
                <SetTr key={h.id}>
                    <SetTd label="Mulai" main className="tabular-nums">{new Date(h.startedAt).toLocaleString('id-ID')}</SetTd>
                    <SetTd label="Jenis">{typeLabel(h.backupType)}</SetTd>
                    <SetTd label="Status"><span title={h.errorMessage ?? undefined}><BackupStatus status={h.status} /></span></SetTd>
                    <SetTd label="Ukuran" className="tabular-nums">{h.fileSizeBytes ? formatBytes(h.fileSizeBytes) : '—'}</SetTd>
                    <SetTd label="Durasi" className="tabular-nums">{durationText(h)}</SetTd>
                    <SetTd end>{h.status === 'SUCCESS' && <Button variant="subtle" size="sm" onClick={() => onRestore(h)}>Pulihkan</Button>}</SetTd>
                </SetTr>
            ))}
        </SetTable>
    );

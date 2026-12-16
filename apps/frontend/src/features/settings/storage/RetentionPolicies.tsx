import React from 'react';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { SetGroup, SetLine, SetSwitchLine, SetTable, SetTd, SetTr } from '@/features/settings/components/SettingsLayout';
import type { RetentionSettings, StorageSettings } from './storageModel';
import { compressionOf, durationLabel } from './storageModel';

type Kind = 'attachments' | 'notes' | 'discussions';
const KINDS: { key: Kind; label: string }[] = [
    { key: 'attachments', label: 'Lampiran' },
    { key: 'notes', label: 'Catatan internal' },
    { key: 'discussions', label: 'Diskusi' },
];

const DaysInput: React.FC<{ id: string; label: string; value: number; min: number; disabled?: boolean; onChange: (v: number) => void }> = ({ id, label, value, min, disabled, onChange }) => (
    <span className="set-days">
        <input id={id} type="number" min={min} max={3650} className="mg-input" aria-label={label} value={value} disabled={disabled}
            onChange={(e) => onChange(parseInt(e.target.value, 10) || min)} />
        <span>hari</span>
        <small>{durationLabel(value)}</small>
    </span>
);

const PolicyRow: React.FC<{ label: string; value: RetentionSettings; onChange: (v: RetentionSettings) => void }> = ({ label, value, onChange }) => (
    <SetTr muted={!value.enabled}>
        <SetTd label="Data" main>{label}</SetTd>
        <SetTd label="Hapus otomatis">
            <MgSwitch checked={value.enabled} onChange={(enabled) => onChange({ ...value, enabled })} label={`Hapus ${label} otomatis`} />
        </SetTd>
        <SetTd label="Setelah">
            <DaysInput id={`ret-${label}`} label={`Umur ${label} sebelum dihapus`} value={value.retentionDays} min={0} disabled={!value.enabled}
                onChange={(retentionDays) => onChange({ ...value, retentionDays })} />
        </SetTd>
        <SetTd label="Hanya tiket selesai">
            <input type="checkbox" className="mg-check" aria-label={`${label}: hanya dari tiket selesai`} checked={value.onlyResolvedTickets}
                disabled={!value.enabled} onChange={(e) => onChange({ ...value, onlyResolvedTickets: e.target.checked })} />
        </SetTd>
    </SetTr>
);

interface Props {
    draft: StorageSettings;
    onChange: (next: StorageSettings) => void;
    onCompressNow: () => void;
    previewing: boolean;
}

export const RetentionPolicies: React.FC<Props> = ({ draft, onChange, onCompressNow, previewing }) => {
    const c = compressionOf(draft);
    const setC = (p: Partial<typeof c>) => onChange({ ...draft, imageCompression: { ...c, ...p } });
    return (
        <>
            <SetGroup title="Pembersihan otomatis">
                <SetSwitchLine label="Jalankan tiap hari" sub="Setiap pukul 02.00, mengikuti aturan di bawah."
                    checked={draft.autoCleanupEnabled} onChange={(v) => onChange({ ...draft, autoCleanupEnabled: v })} />
            </SetGroup>
            <SetGroup flush title="Aturan hapus" sub="0 hari berarti tidak pernah dihapus.">
                <SetTable cols="minmax(140px,1.2fr) 110px minmax(180px,1.4fr) 130px" head={['Data', 'Hapus otomatis', 'Setelah', 'Hanya tiket selesai']} label="Aturan hapus">
                    {KINDS.map((k) => (
                        <PolicyRow key={k.key} label={k.label} value={draft[k.key]} onChange={(v) => onChange({ ...draft, [k.key]: v })} />
                    ))}
                </SetTable>
            </SetGroup>
            <SetGroup title="Kompres gambar ke WebP" sub="Gambar dan tangkapan layar lama dikecilkan, bukan dihapus."
                actions={c.enabled ? <Button variant="soft" size="sm" onClick={onCompressNow} loading={previewing}>Kompres sekarang</Button> : undefined}>
                <SetSwitchLine label="Kompres otomatis" checked={c.enabled} onChange={(enabled) => setC({ enabled })} />
                {c.enabled && (
                    <>
                        <SetLine label="Kompres setelah" htmlFor="cmp-days">
                            <DaysInput id="cmp-days" label="Umur gambar sebelum dikompres" value={c.retentionDays} min={1} onChange={(retentionDays) => setC({ retentionDays })} />
                        </SetLine>
                        <SetSwitchLine label="Hanya tiket selesai" checked={c.onlyResolvedTickets} onChange={(onlyResolvedTickets) => setC({ onlyResolvedTickets })} />
                    </>
                )}
            </SetGroup>
        </>
    );
};

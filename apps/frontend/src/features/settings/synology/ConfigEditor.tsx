import React from 'react';
import { Button } from '@/components/ui/button';
import { SetGroup, SetLine, SetSeg } from '@/features/settings/components/SettingsLayout';
import type { ConfigForm } from './synologyModel';
import { BACKUP_TYPES } from './synologyModel';
import type { useConfigEditor } from './useSynology';

type Editor = ReturnType<typeof useConfigEditor>;

const Field: React.FC<{ id: string; label: string; sub?: string; hint?: React.ReactNode; value: string; type?: string; placeholder?: string; onChange: (v: string) => void; children?: React.ReactNode }> = ({ id, label, sub, hint, value, type = 'text', placeholder, onChange, children }) => (
    <SetLine label={label} htmlFor={id} sub={sub} hint={hint}>
        <span className="set-input-row">
            <input id={id} className="mg-input" type={type} value={value} placeholder={placeholder} autoComplete={type === 'password' ? 'new-password' : 'off'}
                onChange={(e) => onChange(e.target.value)} />
            {children}
        </span>
    </SetLine>
);

export const ConfigEditor: React.FC<{ editor: Editor; onBrowse: () => void; browsing: boolean }> = ({ editor, onBrowse, browsing }) => {
    const { form, patch, editingId } = editor;
    const set = (k: keyof ConfigForm) => (v: string) => patch({ [k]: v } as Partial<ConfigForm>);
    const typeDesc = BACKUP_TYPES.find((t) => t.value === form.backupType)?.desc;
    return (
        <SetGroup title={editingId ? `Ubah ${form.name || 'konfigurasi'}` : 'Konfigurasi baru'}
            sub="Sambungkan iDesk ke Synology DSM untuk backup terjadwal.">
            <Field id="syn-name" label="Nama" value={form.name} placeholder="Backup harian" onChange={set('name')} />
            <SetLine label="Jenis backup" hint={typeDesc}>
                <SetSeg label="Jenis backup" value={form.backupType} onChange={(v) => patch({ backupType: v })}
                    options={BACKUP_TYPES.map((t) => ({ value: t.value, label: t.label }))} />
            </SetLine>
            <Field id="syn-host" label="Host" sub="IP atau domain" value={form.synologyHost} placeholder="192.168.2.17" onChange={set('synologyHost')} />
            <Field id="syn-port" label="Port DSM" value={form.synologyPort} placeholder="5001" onChange={set('synologyPort')} />
            <Field id="syn-user" label="Username DSM" value={form.synologyUsername} onChange={set('synologyUsername')} />
            <Field id="syn-pass" label="Password DSM" type="password" value={form.synologyPassword}
                sub={editingId ? 'Kosongkan kalau tidak diganti' : undefined}
                placeholder={editingId ? 'Pakai password tersimpan' : ''} onChange={set('synologyPassword')} />
            <Field id="syn-dest" label="Folder tujuan" value={form.destinationPath} placeholder="/iDesk-Backups" onChange={set('destinationPath')}
                hint={<>Database masuk ke <span className="set-mono">{form.destinationPath || '/iDesk-Backups'}/database/</span>, lampiran ke <span className="set-mono">…/attachments/</span>. Lampiran baru ikut disalin ke NAS di latar belakang.</>}>
                <Button type="button" variant="soft" onClick={onBrowse} loading={browsing} disabled={!editor.hasCredentials}>Pilih</Button>
            </Field>
            <Field id="syn-time" label="Jam backup harian" type="time" value={form.scheduleTime} onChange={set('scheduleTime')} />
            <Field id="syn-ret" label="Simpan backup" sub="dalam hari" type="number" value={form.retentionDays} onChange={set('retentionDays')} />
            <div className="set-form-foot">
                <Button type="button" variant="subtle" onClick={editor.testConnection} loading={editor.testing}>Tes koneksi</Button>
                <span className="set-spacer" />
                <Button type="button" variant="soft" onClick={editor.close}>Batal</Button>
                <Button type="button" variant="primary" onClick={editor.save} loading={editor.saving}>{editingId ? 'Simpan perubahan' : 'Simpan konfigurasi'}</Button>
            </div>
        </SetGroup>
    );
};

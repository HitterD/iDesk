import React, { useState } from 'react';
import { KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { formatRelativeTime } from '@/lib/utils/dateFormat';
import { SetHead } from '../components/SettingsParts';
import { SetEmpty, SetGroup, SetSeg, SetTable, SetTd, SetTr } from '../components/SettingsLayout';
import {
    PERMISSION_LABEL, apiBaseUrl, useApiModules, useIntegrationAppMutations, useIntegrationApps,
    type IntegrationApp, type IntegrationAppInput, type IssuedSecret,
} from './api';
import { IntegrationAppDialog } from './IntegrationAppDialog';
import { SecretDialog } from './SecretDialog';
import { QuickStart } from './QuickStart';
import './integration-apps.css';

type Confirm = { kind: 'rotate' | 'delete'; app: IntegrationApp } | null;
type Mut = ReturnType<typeof useIntegrationAppMutations>;

const AppRow: React.FC<{ app: IntegrationApp; moduleName: (s: string) => string; update: Mut['update']; onEdit: () => void; onAsk: (c: Confirm) => void }> = ({ app, moduleName, update, onEdit, onAsk }) => (
    <SetTr muted={!app.isActive}>
        <SetTd label="Aplikasi" main>
            <span className="set-two"><span>{app.name}</span>
                <small><span className="set-mono">{app.clientId}</span> · secret ••••{app.secretHint} · {app.lastUsedAt ? `dipakai ${formatRelativeTime(app.lastUsedAt)}` : 'belum pernah dipakai'}</small></span>
        </SetTd>
        <SetTd label="Akses">
            <span className="set-two"><span>{app.modules.map(moduleName).join(', ')}</span>
                <small>{app.permissions.map((p) => PERMISSION_LABEL[p] ?? p).join(' · ')}</small></span>
        </SetTd>
        <SetTd label="Webhook">{app.webhookUrl ? <span className="set-mono truncate" title={app.webhookUrl}>{app.webhookUrl}</span> : <span className="text-ink-3">Tidak dipakai</span>}</SetTd>
        <SetTd label="Aktif">
            <MgSwitch checked={app.isActive} label={`${app.name} aktif`} disabled={update.isPending && update.variables?.id === app.id}
                onChange={(v) => update.mutate({ id: app.id, isActive: v })} />
        </SetTd>
        <SetTd end>
            <button type="button" className="res-icon-btn" aria-label={`Ubah ${app.name}`} title="Ubah" onClick={onEdit}><Pencil /></button>
            <button type="button" className="res-icon-btn" aria-label={`Buat secret baru ${app.name}`} title="Buat secret baru" onClick={() => onAsk({ kind: 'rotate', app })}><KeyRound /></button>
            <button type="button" className="res-icon-btn" aria-label={`Hapus ${app.name}`} title="Hapus" onClick={() => onAsk({ kind: 'delete', app })}><Trash2 /></button>
        </SetTd>
    </SetTr>
);

/** Settings > Integrasi aplikasi: office apps (EBBK, ...) that file and follow tickets through the API. */
export const IntegrationAppsTab: React.FC = () => {
    const { data: apps = [], isLoading } = useIntegrationApps();
    const { data: modules = [] } = useApiModules();
    const muts = useIntegrationAppMutations();
    const { create, update, rotate, remove } = muts;
    const [editing, setEditing] = useState<IntegrationApp | 'new' | null>(null);
    const [issued, setIssued] = useState<IssuedSecret | null>(null);
    const [confirm, setConfirm] = useState<Confirm>(null);
    const [guideId, setGuideId] = useState<string>('');
    const moduleName = (slug: string) => modules.find((m) => m.slug === slug)?.name ?? slug;
    const guideApp = apps.find((a) => a.id === guideId) ?? apps[0];

    const save = (input: IntegrationAppInput) => {
        if (editing === 'new') create.mutate(input, { onSuccess: (result) => { setEditing(null); setIssued(result); } });
        else if (editing) update.mutate({ id: editing.id, ...input }, { onSuccess: () => { setEditing(null); toast.success('Perubahan disimpan'); } });
    };
    const runConfirm = () => {
        if (!confirm) return;
        if (confirm.kind === 'rotate') rotate.mutate(confirm.app.id, { onSuccess: (result) => { setConfirm(null); setIssued(result); } });
        else remove.mutate(confirm.app.id, { onSuccess: () => { setConfirm(null); toast.success(`${confirm.app.name} dihapus`); } });
    };

    return (
        <div>
            <SetHead title="Integrasi aplikasi"
                sub="Aplikasi kantor lain, misalnya EBBK, bisa membuat tiket atas nama NIK HRIS dan memantau progresnya lewat API, sama seperti iPop."
                actions={<Button variant="primary" onClick={() => setEditing('new')}><Plus aria-hidden="true" />Tambah aplikasi</Button>} />
            <SetGroup flush title="Aplikasi terhubung" sub={<>Base URL <span className="set-mono">{apiBaseUrl()}</span></>}>
                {isLoading ? <SetEmpty>Memuat aplikasi…</SetEmpty> : apps.length === 0 ? (
                    <SetEmpty>Belum ada aplikasi. Tambahkan aplikasi, pilih modul dan fitur yang boleh dipakai, lalu berikan Client ID dan secret ke developernya.</SetEmpty>
                ) : (
                    <SetTable cols="minmax(200px,1.3fr) minmax(180px,1.2fr) minmax(120px,1fr) 64px 112px" head={['Aplikasi', 'Akses', 'Webhook', 'Aktif', '']} label="Aplikasi terhubung">
                        {apps.map((app) => <AppRow key={app.id} app={app} moduleName={moduleName} update={update} onEdit={() => setEditing(app)} onAsk={setConfirm} />)}
                    </SetTable>
                )}
            </SetGroup>
            {guideApp && (
                <SetGroup title="Panduan cepat" sub="Contoh siap salin untuk developer aplikasi."
                    actions={apps.length > 1 && <SetSeg label="Aplikasi" value={guideApp.id} onChange={setGuideId} options={apps.map((a) => ({ value: a.id, label: a.name }))} />}>
                    <QuickStart app={guideApp} />
                </SetGroup>
            )}
            <ConfirmDialog isOpen={confirm !== null} onClose={() => setConfirm(null)} onConfirm={runConfirm}
                variant={confirm?.kind === 'delete' ? 'danger' : 'warning'} isLoading={rotate.isPending || remove.isPending}
                title={confirm?.kind === 'rotate' ? `Buat secret baru untuk ${confirm.app.name}?` : `Hapus ${confirm?.app.name ?? ''}?`}
                message={confirm?.kind === 'rotate'
                    ? 'Secret lama langsung tidak berlaku. Aplikasi akan gagal memanggil API sampai developernya memasang secret baru.'
                    : 'Aplikasi tidak bisa memanggil API lagi. Tiket yang sudah dibuat tetap ada.'}
                confirmText={confirm?.kind === 'rotate' ? 'Buat secret baru' : 'Hapus'} cancelText="Batal" />
            <IntegrationAppDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}
                app={editing && editing !== 'new' ? editing : undefined} saving={create.isPending || update.isPending} onSubmit={save} />
            <SecretDialog issued={issued} onClose={() => setIssued(null)} />
        </div>
    );
};

export default IntegrationAppsTab;

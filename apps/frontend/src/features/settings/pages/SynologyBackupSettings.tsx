import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { SetEmpty, SetGroup } from '../components/SettingsLayout';
import { ConfigTable, HistoryTable } from '../synology/BackupTables';
import { ConfigEditor } from '../synology/ConfigEditor';
import { NasBrowserDialog } from '../synology/NasBrowserDialog';
import { RestoreConfirmDialog, RestoreHubDialog } from '../synology/RestoreDialogs';
import type { BackupConfig, NasItem } from '../synology/synologyModel';
import { useBackupData, useConfigEditor, useNasBrowser, useRestore, type RestoreSource } from '../synology/useSynology';

export default function SynologyBackupSettings() {
    const data = useBackupData();
    const editor = useConfigEditor(() => void data.reload());
    const browser = useNasBrowser();
    const restore = useRestore(() => void data.reload());
    const [hubOpen, setHubOpen] = useState(false);
    const [nasConfigId, setNasConfigId] = useState('');
    const [pickedFile, setPickedFile] = useState<NasItem | null>(null);
    const [toDelete, setToDelete] = useState<BackupConfig | null>(null);

    useEffect(() => { if (!nasConfigId && data.configs[0]) setNasConfigId(data.configs[0].id); }, [data.configs, nasConfigId]);

    const pick = (s: RestoreSource) => { setHubOpen(false); restore.request(s); };
    const browseDestination = () => {
        const f = editor.form;
        browser.openAt({ host: f.synologyHost, port: parseInt(f.synologyPort, 10), user: f.synologyUsername, pass: f.synologyPassword, configId: editor.editingId ?? undefined, includeFiles: false }, f.destinationPath || '/');
    };
    const browseForRestore = () => {
        const c = data.configs.find((x) => x.id === nasConfigId) ?? data.configs[0];
        if (!c) { toast.error('Pilih konfigurasi Synology dulu'); return; }
        setPickedFile(null);
        browser.openAt({ host: c.synologyHost, port: c.synologyPort, user: c.synologyUsername ?? '', pass: '', configId: c.id, includeFiles: true }, c.destinationFolder || '/');
    };
    const confirmBrowser = () => {
        if (browser.mode === 'destination') { editor.patch({ destinationPath: browser.path }); browser.close(); return; }
        if (!pickedFile) return;
        browser.close();
        pick({ kind: 'nas', configId: nasConfigId, file: { path: pickedFile.path, name: pickedFile.name } });
    };

    return (
        <div>
            {editor.open && <ConfigEditor editor={editor} onBrowse={browseDestination} browsing={browser.busy} />}
            <SetGroup flush title="Backup ke Synology NAS" sub="Backup terjadwal, salinan lampiran dan pemulihan database."
                actions={<>
                    <Button variant="subtle" size="sm" onClick={data.syncUploads} loading={data.syncing}>Sinkronkan file</Button>
                    <Button variant="soft" size="sm" onClick={() => setHubOpen(true)}>Pulihkan database</Button>
                    {!editor.open && <Button variant="primary" size="sm" onClick={editor.openNew}>Tambah konfigurasi</Button>}
                </>}>
                {data.loading ? <SetEmpty>Memuat konfigurasi…</SetEmpty> : data.configs.length === 0 ? (
                    <SetEmpty>Belum ada konfigurasi backup.</SetEmpty>
                ) : (
                    <ConfigTable configs={data.configs} running={data.running} onRun={data.runNow} onEdit={editor.openEdit} onDelete={setToDelete} />
                )}
            </SetGroup>
            <SetGroup flush title="Riwayat backup" sub="30 terakhir">
                <HistoryTable history={data.history} onRestore={(item) => pick({ kind: 'history', item })} />
            </SetGroup>
            <NasBrowserDialog browser={browser} picked={pickedFile} onPickFile={setPickedFile} onConfirm={confirmBrowser} />
            <RestoreHubDialog open={hubOpen} onClose={() => setHubOpen(false)} history={data.history} configs={data.configs}
                nasConfigId={nasConfigId} onNasConfig={setNasConfigId} onBrowseNas={() => { setHubOpen(false); browseForRestore(); }} onPick={pick} />
            <RestoreConfirmDialog restore={restore} />
            <ConfirmDialog isOpen={toDelete !== null} onClose={() => setToDelete(null)} variant="danger" confirmText="Hapus"
                title="Hapus konfigurasi backup?" message={`"${toDelete?.name ?? ''}" berhenti berjalan. File backup yang sudah ada di NAS tidak ikut terhapus.`}
                onConfirm={() => { if (toDelete) void data.remove(toDelete.id); setToDelete(null); }} />
        </div>
    );
}

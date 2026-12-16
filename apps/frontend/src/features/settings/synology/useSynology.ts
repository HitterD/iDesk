import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { BackupConfig, BackupHistory, ConfigForm, NasItem } from './synologyModel';
import { EMPTY_FORM, apiMessage, configPayload, formFromConfig, parentPath } from './synologyModel';

/** Configs and history, plus the actions that only need a config id. */
export function useBackupData() {
    const [configs, setConfigs] = useState<BackupConfig[]>([]);
    const [history, setHistory] = useState<BackupHistory[]>([]);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);

    const reload = useCallback(async () => {
        try {
            const [c, h] = await Promise.all([api.get('/backup/configs'), api.get('/backup/history?limit=30')]);
            setConfigs(c.data ?? []);
            setHistory(h.data ?? []);
        } catch {
            toast.error('Gagal memuat data backup');
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => { void reload(); }, [reload]);

    const syncUploads = async () => {
        setSyncing(true);
        try {
            const res = await api.post('/backup/sync-uploads');
            toast.success(res.data?.message || 'File berhasil disinkronkan ke Synology');
            void reload();
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal menyinkronkan file ke Synology'));
        } finally {
            setSyncing(false);
        }
    };
    const runNow = async (id: string) => {
        setRunning(id);
        try {
            await api.post(`/backup/execute/${id}`, {});
            toast.success('Backup selesai dijalankan');
            void reload();
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal menjalankan backup'));
        } finally {
            setRunning(null);
        }
    };
    const remove = async (id: string) => {
        try {
            await api.delete(`/backup/configs/${id}`);
            toast.success('Konfigurasi backup dihapus');
            void reload();
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal menghapus konfigurasi'));
        }
    };
    return { configs, history, loading, running, syncing, reload, syncUploads, runNow, remove };
}

/** The create/edit form for one config. */
export function useConfigEditor(onSaved: () => void) {
    const [open, setOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [form, setForm] = useState<ConfigForm>(EMPTY_FORM);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);
    const patch = (p: Partial<ConfigForm>) => setForm((f) => ({ ...f, ...p }));
    const hasCredentials = Boolean(form.synologyHost && form.synologyUsername && (form.synologyPassword || editingId));

    const openNew = () => { setEditingId(null); setForm(EMPTY_FORM); setOpen(true); };
    const openEdit = (c: BackupConfig) => { setEditingId(c.id); setForm(formFromConfig(c)); setOpen(true); };
    const close = () => { setOpen(false); setEditingId(null); };

    const testConnection = async () => {
        if (!hasCredentials) { toast.error('Isi host, username dan password dulu untuk tes koneksi'); return; }
        setTesting(true);
        try {
            const body: Record<string, unknown> = { synologyHost: form.synologyHost.trim(), synologyPort: parseInt(form.synologyPort, 10), synologyUsername: form.synologyUsername.trim() };
            if (form.synologyPassword) body.synologyPassword = form.synologyPassword.trim();
            if (editingId) body.configId = editingId;
            const { data } = await api.post('/backup/test-connection', body);
            (data.success ? toast.success : toast.error)(data.message);
        } catch (e) {
            toast.error(apiMessage(e, 'Tes koneksi gagal'));
        } finally {
            setTesting(false);
        }
    };
    const save = async () => {
        if (!form.name || !form.synologyHost || !form.synologyUsername || !form.destinationPath) { toast.error('Lengkapi semua kolom wajib'); return; }
        if (!editingId && !form.synologyPassword) { toast.error('Password Synology wajib untuk konfigurasi baru'); return; }
        setSaving(true);
        try {
            if (editingId) await api.patch(`/backup/configs/${editingId}`, configPayload(form));
            else await api.post('/backup/configs', configPayload(form));
            toast.success(editingId ? 'Konfigurasi backup diperbarui' : 'Konfigurasi backup dibuat');
            close();
            onSaved();
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal menyimpan konfigurasi'));
        } finally {
            setSaving(false);
        }
    };
    return { open, editingId, form, patch, testing, saving, hasCredentials, openNew, openEdit, close, testConnection, save };
}

export interface NasConnection { host: string; port: number; user: string; pass: string; configId?: string; includeFiles: boolean }

/** Folder/file browser on the NAS. The connection is fixed when it opens, so every level uses the same one. */
export function useNasBrowser() {
    const [conn, setConn] = useState<NasConnection | null>(null);
    const [path, setPath] = useState('/');
    const [items, setItems] = useState<NasItem[]>([]);
    const [busy, setBusy] = useState(false);

    const load = async (c: NasConnection, target: string) => {
        setBusy(true);
        try {
            const body: Record<string, unknown> = { synologyHost: c.host.trim(), synologyPort: c.port, synologyUsername: c.user.trim(), path: target, includeFiles: c.includeFiles };
            if (c.pass.trim()) body.synologyPassword = c.pass.trim();
            if (c.configId) body.configId = c.configId;
            const { data } = await api.post('/backup/list-folders', body);
            if (data.success) { setItems(data.folders || []); setPath(target); }
            else toast.error(data.message || 'Gagal mengambil daftar folder');
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal membuka folder NAS'));
        } finally {
            setBusy(false);
        }
    };
    const openAt = (c: NasConnection, start: string) => { setConn(c); setPath(start); setItems([]); void load(c, start); };
    const enter = (target: string) => conn && load(conn, target);
    const up = () => conn && path !== '/' && load(conn, parentPath(path));
    const close = () => { setConn(null); setItems([]); };
    return { isOpen: conn !== null, mode: conn?.includeFiles ? 'restore' as const : 'destination' as const, path, items, busy, openAt, enter, up, close };
}

export type RestoreSource =
    | { kind: 'history'; item: BackupHistory }
    | { kind: 'nas'; configId: string; file: { path: string; name: string } }
    | { kind: 'upload'; file: File };

/** Runs a restore once the admin typed RESTORE. */
export function useRestore(onDone: () => void) {
    const [source, setSource] = useState<RestoreSource | null>(null);
    const [snapshot, setSnapshot] = useState(true);
    const [restoring, setRestoring] = useState(false);

    const request = (s: RestoreSource) => { setSnapshot(true); setSource(s); };
    const run = async () => {
        if (!source) return;
        setRestoring(true);
        try {
            const res = await sendRestore(source, snapshot);
            toast.success(res.data?.message || 'Database berhasil dipulihkan');
            setSource(null);
            onDone();
        } catch (e) {
            toast.error(apiMessage(e, 'Gagal memulihkan database'));
        } finally {
            setRestoring(false);
        }
    };
    return { source, snapshot, setSnapshot, restoring, request, cancel: () => setSource(null), run };
}

function sendRestore(s: RestoreSource, createSnapshot: boolean) {
    if (s.kind === 'history') return api.post(`/backup/restore/history/${s.item.id}`, { createSnapshot });
    if (s.kind === 'nas') return api.post('/backup/restore/nas', { configId: s.configId, nasFilePath: s.file.path, createSnapshot });
    const form = new FormData();
    form.append('file', s.file);
    form.append('createSnapshot', String(createSnapshot));
    return api.post('/backup/restore/upload', form, { headers: { 'Content-Type': 'multipart/form-data' } });
}

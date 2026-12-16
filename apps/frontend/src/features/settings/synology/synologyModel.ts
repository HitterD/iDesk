export type BackupType = 'DATABASE' | 'FILES' | 'FULL';

export interface BackupConfig {
    id: string;
    name: string;
    synologyHost: string;
    synologyPort: number;
    synologyUsername?: string;
    backupType: BackupType;
    destinationFolder: string;
    scheduleCron: string;
    retentionDays: number;
    isActive: boolean;
    lastBackupAt: string | null;
    lastBackupStatus: string | null;
}

export interface BackupHistory {
    id: string;
    configId: string;
    status: 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
    backupType: string;
    startedAt: string;
    completedAt: string | null;
    filePath?: string | null;
    fileSizeBytes: number | null;
    errorMessage: string | null;
}

export interface NasItem { name: string; path: string; isDir: boolean; size?: number }

export interface ConfigForm {
    name: string;
    synologyHost: string;
    synologyPort: string;
    synologyUsername: string;
    synologyPassword: string;
    destinationPath: string;
    backupType: BackupType;
    scheduleTime: string;
    retentionDays: string;
}

export const EMPTY_FORM: ConfigForm = {
    name: '', synologyHost: '', synologyPort: '5001', synologyUsername: '', synologyPassword: '',
    destinationPath: '/iDesk-Backups', backupType: 'DATABASE', scheduleTime: '02:00', retentionDays: '30',
};

export const BACKUP_TYPES: { value: BackupType; label: string; desc: string }[] = [
    { value: 'FULL', label: 'Lengkap', desc: 'Database dan semua file. Disarankan.' },
    { value: 'DATABASE', label: 'Database', desc: 'Dump .sql.gz: tiket, chat dan tabel lain.' },
    { value: 'FILES', label: 'File', desc: 'Arsip .tar.gz: lampiran dan media.' },
];

export const typeLabel = (t: string) => BACKUP_TYPES.find((b) => b.value === t)?.label ?? t;

/** "0 2 * * *" → "02:00". */
export function cronToTime(cron: string | null | undefined): string | null {
    const parts = (cron ?? '').split(' ');
    if (parts.length < 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
    return `${parts[1].padStart(2, '0')}:${parts[0].padStart(2, '0')}`;
}

export const formFromConfig = (c: BackupConfig): ConfigForm => ({
    name: c.name, synologyHost: c.synologyHost, synologyPort: String(c.synologyPort || 5001), synologyUsername: c.synologyUsername || '',
    synologyPassword: '', destinationPath: c.destinationFolder || '/iDesk-Backups', backupType: c.backupType,
    scheduleTime: cronToTime(c.scheduleCron) ?? '02:00', retentionDays: String(c.retentionDays || 30),
});

/** Body for create/update; the password goes only when typed. */
export function configPayload(f: ConfigForm) {
    const body: Record<string, unknown> = {
        name: f.name.trim(), synologyHost: f.synologyHost.trim(), synologyPort: parseInt(f.synologyPort, 10),
        synologyUsername: f.synologyUsername.trim(), destinationPath: f.destinationPath.trim(), backupType: f.backupType,
        scheduleTime: f.scheduleTime, retentionDays: parseInt(f.retentionDays, 10),
    };
    if (f.synologyPassword) body.synologyPassword = f.synologyPassword.trim();
    return body;
}

export const parentPath = (path: string) => {
    const segs = path.split('/').filter(Boolean);
    segs.pop();
    return segs.length ? `/${segs.join('/')}` : '/';
};

export const durationText = (h: BackupHistory) =>
    h.completedAt ? `${Math.round((new Date(h.completedAt).getTime() - new Date(h.startedAt).getTime()) / 1000)} dtk` : '—';

export const apiMessage = (err: unknown, fallback: string) =>
    (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

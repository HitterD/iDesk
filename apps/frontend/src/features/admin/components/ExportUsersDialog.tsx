import { useId, useState } from 'react';
import { format as formatDate } from 'date-fns';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import api from '@/lib/api';
import type { User } from '@/types/admin.types';
import { getRoleLabel } from './agent-management/agent-types';
import { USER_VIEWS, userFilterParams, type UserListFilters } from './agent-management/user-views';

/** Either the list as it is filtered now, or the checked users. */
export type ExportTarget =
    | { kind: 'list'; filters: UserListFilters; total: number }
    | { kind: 'selected'; users: readonly User[] };

type Scope = 'current' | 'all';
type FileFormat = 'xlsx' | 'csv';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Columns the server knows (backend USER_EXPORT_FIELDS). */
const COLUMNS = [
    { key: 'email', label: 'Email', isRequired: true, isDefault: true },
    { key: 'fullName', label: 'Nama', isRequired: true, isDefault: true },
    { key: 'role', label: 'Role', isDefault: true },
    { key: 'siteCode', label: 'Site', isDefault: true },
    { key: 'isActive', label: 'Status akun', isDefault: true },
    { key: 'employeeId', label: 'NIK' },
    { key: 'department', label: 'Departemen' },
    { key: 'jobTitle', label: 'Jabatan' },
    { key: 'phoneNumber', label: 'Telepon' },
    { key: 'createdAt', label: 'Tanggal dibuat' },
] as const;

function saveFile(content: BlobPart, type: string, name: string): void {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
}

async function exportUsers(target: ExportTarget, scope: Scope, format: FileFormat, fields: string): Promise<void> {
    const options = { responseType: format === 'xlsx' ? 'blob' : 'json' } as const;
    const filters = target.kind === 'list' && scope === 'current' ? userFilterParams(target.filters, 'site') : {};
    const { data } = target.kind === 'selected'
        ? await api.post('/users/export', { format, fields, userIds: target.users.map((user) => user.id) }, options)
        : await api.get(`/users/export?${new URLSearchParams({ format, fields, ...filters })}`, options);
    if (format === 'xlsx') saveFile(data, XLSX_TYPE, `users_${formatDate(new Date(), 'yyyy-MM-dd')}.xlsx`);
    else saveFile(data.data, 'text/csv', data.filename);
}

const describeFilters = ({ view, search, site, role }: UserListFilters): string =>
    [USER_VIEWS[view].label, search && `“${search}”`, site !== 'ALL' && `site ${site}`, role !== 'ALL' && getRoleLabel(role)].filter(Boolean).join(', ');

export function ExportUsersDialog({ target, onClose }: { target: ExportTarget; onClose: () => void }) {
    const [scope, setScope] = useState<Scope>('current');
    const [format, setFormat] = useState<FileFormat>('xlsx');
    const [columns, setColumns] = useState<ReadonlySet<string>>(new Set(COLUMNS.filter((c) => 'isDefault' in c).map((c) => c.key)));
    const [isExporting, setIsExporting] = useState(false);
    const formatId = useId();
    const count = target.kind === 'selected' ? target.users.length : target.total;
    const isAll = target.kind === 'list' && scope === 'all';
    const countText = `${count.toLocaleString('id-ID')} user`;

    const toggle = (key: string) => setColumns((prev) => (prev.has(key) ? new Set([...prev].filter((k) => k !== key)) : new Set(prev).add(key)));
    const handleExport = async () => {
        setIsExporting(true);
        try {
            await exportUsers(target, scope, format, COLUMNS.map((c) => c.key).filter((key) => columns.has(key)).join(','));
            toast.success(isAll ? 'Semua user diekspor.' : `${countText} diekspor.`);
            onClose();
        } catch {
            toast.error('Export gagal. Coba lagi.');
        } finally {
            setIsExporting(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !isExporting) onClose(); }}>
            <DialogContent aria-modal="true" className="mg-u-dlg">
                <div className="grid gap-1 pr-8">
                    <DialogTitle className="leading-snug">Export user</DialogTitle>
                    <DialogDescription>{target.kind === 'selected' ? `${countText} yang kamu centang` : 'Jumlah di tombol sama dengan isi file.'}</DialogDescription>
                </div>
                {target.kind === 'list' && (
                    <fieldset className="mg-u-radios">
                        <legend className="sr-only">Cakupan</legend>
                        <label><input type="radio" name="export-scope" checked={scope === 'current'} onChange={() => setScope('current')} />
                            <span><b>{countText} yang sedang tampil</b><small>{describeFilters(target.filters)}</small></span></label>
                        <label><input type="radio" name="export-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
                            <span><b>Semua user</b><small>Termasuk yang nonaktif</small></span></label>
                    </fieldset>
                )}
                <div className="grid gap-1.5">
                    <label htmlFor={formatId} className="text-xs font-semibold">Format</label>
                    <select id={formatId} className="mg-u-select" value={format} onChange={(e) => setFormat(e.target.value as FileFormat)}>
                        <option value="xlsx">Excel (.xlsx)</option>
                        <option value="csv">CSV</option>
                    </select>
                </div>
                <details className="mg-u-columns">
                    <summary>Kolom ({columns.size} dari {COLUMNS.length})</summary>
                    <div>
                        {COLUMNS.map((column) => (
                            <label key={column.key}>
                                <input type="checkbox" checked={columns.has(column.key)} disabled={'isRequired' in column} onChange={() => toggle(column.key)} />{column.label}
                            </label>
                        ))}
                    </div>
                </details>
                <div className="mg-u-dlg-foot">
                    <Button variant="soft" onClick={onClose} disabled={isExporting}>Batal</Button>
                    <Button variant="primary" onClick={handleExport} loading={isExporting} disabled={!isAll && count === 0}>Export {isAll ? 'semua user' : countText}</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

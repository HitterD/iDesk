import React, { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X, UserCheck, AlertTriangle, RefreshCw, SearchCheck } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';

/** A linked iDesk user as GET /hris-sync/account-check lists it (hris-sync.service.ts HrisLinkedUser). */
export interface HrisLinkedUser {
    id: string;
    fullName: string;
    email: string;
    employeeId: string;
    deactivatedAt?: string | null;
    deactivationReason?: string | null;
}

export interface HrisAccountCheck {
    activeEmployees: number;
    reactivationCandidates: HrisLinkedUser[];
    missingFromHris: HrisLinkedUser[];
    errors: string[];
}

export const ACCOUNT_CHECK_QUERY_KEY = ['hris-account-check'] as const;

const REASON_LABELS: Record<string, string> = {
    HRIS_DEPARTED: 'Sinkron HRIS (tanggal keluar)',
    ADMIN: 'Admin',
    BULK: 'Admin (massal)',
    IMPORT: 'Import user',
};

/** Who or what switched the account off, in words; accounts switched off before this was recorded have none. */
export function deactivationLabel(user: HrisLinkedUser): string {
    const who = user.deactivationReason ? REASON_LABELS[user.deactivationReason] ?? user.deactivationReason : 'Tidak tercatat';
    if (!user.deactivatedAt) return who;
    const when = new Date(user.deactivatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    return `${who}, ${when}`;
}

interface HrisAccountCheckDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

/**
 * Compares iDesk accounts with the HRIS roster: switched-off accounts whose employee HRIS still lists
 * as active (the admin picks which to switch back on), and active accounts HRIS has no record of
 * (only listed; the nightly sync no longer switches them off).
 */
export const HrisAccountCheckDialog: React.FC<HrisAccountCheckDialogProps> = ({ isOpen, onClose }) => {
    const queryClient = useQueryClient();
    const [selected, setSelected] = useState<Set<string>>(new Set());

    const check = useQuery({
        queryKey: ACCOUNT_CHECK_QUERY_KEY,
        queryFn: async () => (await api.get<HrisAccountCheck>('/hris-sync/account-check')).data,
        enabled: isOpen,
        staleTime: 0,
    });

    const candidates = useMemo(() => check.data?.reactivationCandidates ?? [], [check.data]);
    const missing = check.data?.missingFromHris ?? [];

    useEffect(() => {
        if (!isOpen) setSelected(new Set());
    }, [isOpen]);

    const reactivate = useMutation({
        mutationFn: async (userIds: string[]) =>
            (await api.post<{ updated: number }>('/users/bulk-status', { userIds, isActive: true })).data,
        onSuccess: (data) => {
            toast.success(`${data.updated} akun diaktifkan kembali`);
            setSelected(new Set());
            queryClient.invalidateQueries({ queryKey: ACCOUNT_CHECK_QUERY_KEY });
            queryClient.invalidateQueries({ queryKey: ['users'] });
            queryClient.invalidateQueries({ queryKey: ['admin-agents'] });
        },
        onError: () => toast.error('Gagal mengaktifkan akun. Coba lagi.'),
    });

    const allSelected = candidates.length > 0 && candidates.every((u) => selected.has(u.id));
    const toggle = (id: string) => setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const toggleAll = () => setSelected(allSelected ? new Set() : new Set(candidates.map((u) => u.id)));

    return (
        <Dialog.Root open={isOpen} onOpenChange={(open) => !open && !reactivate.isPending && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 animate-in fade-in-0 duration-200" />
                <Dialog.Content
                    aria-describedby="hris-account-check-desc"
                    className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-2xl bg-card rounded-2xl shadow-2xl z-50 p-6 border border-border animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto"
                >
                    <div className="flex items-center justify-between pb-4 border-b border-border">
                        <div className="flex items-center gap-3">
                            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400">
                                <SearchCheck className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <div>
                                <Dialog.Title className="text-lg font-bold text-card-foreground">Cek Akun vs HRIS</Dialog.Title>
                                <p id="hris-account-check-desc" className="text-xs text-muted-foreground">
                                    Bandingkan status akun iDesk dengan data karyawan SJATR. Tidak ada yang berubah sampai Anda memilih.
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={reactivate.isPending}
                            aria-label="Tutup"
                            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-fill transition-colors"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>

                    <div className="py-5 space-y-5">
                        {!check.data && check.isFetching ? (
                            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                                Mengambil data karyawan dari SJATR...
                            </p>
                        ) : check.isError ? (
                            <div role="alert" className="flex items-center justify-between gap-3 p-3 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
                                <span>Data HRIS tidak bisa diambil.</span>
                                <button type="button" onClick={() => check.refetch()} className="font-medium underline">Coba lagi</button>
                            </div>
                        ) : check.data && check.data.errors.length > 0 ? (
                            <div role="alert" className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/40 bg-amber-50 dark:bg-amber-900/20 text-sm text-amber-800 dark:text-amber-300">
                                <p className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" aria-hidden="true" />Data HRIS tidak lengkap, jadi tidak ada yang dibandingkan.</p>
                                <ul className="mt-1 list-disc pl-5 text-xs">{check.data.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                            </div>
                        ) : check.data ? (
                            <>
                                <section aria-labelledby="hris-candidates-title" className="space-y-2">
                                    <div className="flex items-center justify-between gap-3">
                                        <h3 id="hris-candidates-title" className="text-sm font-semibold text-card-foreground">
                                            Nonaktif di iDesk, masih aktif di HRIS ({candidates.length})
                                        </h3>
                                        {candidates.length > 0 && (
                                            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                                                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                                                Pilih semua
                                            </label>
                                        )}
                                    </div>
                                    {candidates.length === 0 ? (
                                        <p className="text-sm text-muted-foreground">Tidak ada. Semua akun nonaktif juga tercatat keluar di HRIS.</p>
                                    ) : (
                                        <ul className="divide-y divide-border rounded-xl border border-border max-h-64 overflow-y-auto">
                                            {candidates.map((u) => (
                                                <li key={u.id}>
                                                    <label className="flex items-start gap-3 p-3 cursor-pointer hover:bg-fill">
                                                        <input
                                                            type="checkbox"
                                                            className="mt-1"
                                                            checked={selected.has(u.id)}
                                                            onChange={() => toggle(u.id)}
                                                            aria-label={`Pilih ${u.fullName}`}
                                                        />
                                                        <span className="min-w-0">
                                                            <span className="block text-sm font-medium text-card-foreground">{u.fullName}</span>
                                                            <span className="block text-xs text-muted-foreground">NIK {u.employeeId} · {u.email}</span>
                                                            <span className="block text-xs text-muted-foreground">Dinonaktifkan oleh: {deactivationLabel(u)}</span>
                                                        </span>
                                                    </label>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </section>

                                <section aria-labelledby="hris-missing-title" className="space-y-2">
                                    <h3 id="hris-missing-title" className="text-sm font-semibold text-card-foreground">
                                        Aktif di iDesk, tidak ada di HRIS ({missing.length})
                                    </h3>
                                    <p className="text-xs text-muted-foreground">
                                        Akun ini tidak dinonaktifkan otomatis. Periksa NIK-nya; nonaktifkan manual hanya kalau karyawannya memang sudah keluar.
                                    </p>
                                    {missing.length > 0 && (
                                        <ul className="divide-y divide-border rounded-xl border border-border max-h-48 overflow-y-auto">
                                            {missing.map((u) => (
                                                <li key={u.id} className="p-3">
                                                    <span className="block text-sm font-medium text-card-foreground">{u.fullName}</span>
                                                    <span className="block text-xs text-muted-foreground">NIK {u.employeeId} · {u.email}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </section>
                            </>
                        ) : null}
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={reactivate.isPending}
                            className="px-4 py-2.5 bg-card border border-border text-card-foreground font-medium rounded-xl hover:bg-fill transition-colors text-sm disabled:opacity-50"
                        >
                            Tutup
                        </button>
                        <button
                            type="button"
                            onClick={() => reactivate.mutate([...selected])}
                            disabled={selected.size === 0 || reactivate.isPending}
                            className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl transition-colors text-sm shadow-sm disabled:opacity-50"
                        >
                            <UserCheck className="w-4 h-4" aria-hidden="true" />
                            {reactivate.isPending ? 'Mengaktifkan...' : selected.size > 0 ? `Aktifkan ${selected.size} akun` : 'Aktifkan akun'}
                        </button>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

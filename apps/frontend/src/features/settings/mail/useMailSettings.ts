import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';

export interface MailConfig {
    enabled: boolean;
    host: string;
    port: number;
    secure: boolean;
    authRequired: boolean;
    username: string;
    passwordSet: boolean;
    fromAddress: string;
    envelopeFrom: string;
    allowSelfSignedCert: boolean;
}
export type MailForm = MailConfig & { password: string };

const errText = (e: unknown, fallback: string) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

/** Only the fields the DTO declares; the backend rejects anything else. */
export function savePayload(f: MailForm): Record<string, unknown> {
    const p: Record<string, unknown> = {
        enabled: !!f.enabled, host: f.host ?? '', port: Number(f.port ?? 465), secure: !!f.secure, authRequired: !!f.authRequired,
        username: f.username ?? '', fromAddress: f.fromAddress ?? '', envelopeFrom: f.envelopeFrom ?? '', allowSelfSignedCert: !!f.allowSelfSignedCert,
    };
    if (f.password) p.password = f.password;
    return p;
}

/** Picks the mailbox out of "Name <a@b>" and lower-cases it. */
export const addressOf = (value?: string) => ((value || '').match(/<([^>]+)>/)?.[1] ?? value ?? '').trim().toLowerCase();

export function useMailSettings() {
    const qc = useQueryClient();
    const query = useQuery({ queryKey: ['mail-settings'], queryFn: async () => (await api.get('/settings/mail')).data as MailConfig });
    const [form, setForm] = useState<MailForm | null>(null);
    const [verifyError, setVerifyError] = useState<string | null>(null);
    useEffect(() => { if (query.data) setForm({ ...query.data, password: '' }); }, [query.data]);
    const set = <K extends keyof MailForm>(k: K, v: MailForm[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
    const isDirty = Boolean(form && query.data && JSON.stringify(savePayload(form)) !== JSON.stringify(savePayload({ ...query.data, password: '' })));

    const save = useMutation({
        mutationFn: async (p: Record<string, unknown>) => (await api.patch('/settings/mail', p)).data,
        onSuccess: (res) => {
            void qc.invalidateQueries({ queryKey: ['mail-settings'] });
            setVerifyError(res.verifyFailed ? res.verifyError || 'Koneksi SMTP gagal diverifikasi' : null);
            if (res.verifyFailed) toast.warning(`Tersimpan, tapi koneksi SMTP gagal: ${res.verifyError || 'tanpa keterangan'}`);
            else toast.success('Pengaturan email tersimpan');
        },
        onError: (e) => toast.error(errText(e, 'Gagal menyimpan')),
    });
    const verify = useMutation({
        mutationFn: async (f: MailForm) => {
            const { enabled: _e, fromAddress: _f, ...rest } = savePayload(f);
            return (await api.post('/settings/mail/verify', rest)).data as { success: boolean; error?: string };
        },
        onSuccess: (r) => (r.success ? toast.success('Koneksi SMTP berhasil') : toast.error(`Koneksi gagal: ${r.error || 'tanpa keterangan'}`)),
        onError: (e) => toast.error(errText(e, 'Koneksi gagal')),
    });
    const test = useMutation({
        mutationFn: async (to: string) => (await api.post('/settings/mail/test', { to })).data as { success: boolean; error?: string },
        onSuccess: (r, to) => (r.success ? toast.success(`Email tes terkirim ke ${to}`) : toast.error(r.error || 'Gagal mengirim email tes')),
        onError: (e) => toast.error(errText(e, 'Gagal mengirim email tes')),
    });
    const reset = () => query.data && setForm({ ...query.data, password: '' });
    return { isLoading: query.isLoading, form, set, isDirty, reset, verifyError, save, verify, test };
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';

export interface EmailOutbox {
    /** Notification emails waiting for a retry or for someone's quiet hours to end. */
    waiting: number;
    /** Notification emails that gave up in the last 7 days. */
    failed: number;
    lastError: string | null;
    lastErrorAt: string | null;
    /** Other emails (approvals, reports, reminders); null when the mail queue is not running. */
    otherMail: { waiting: number; failed: number } | null;
}

const KEY = ['mail-outbox'];

/** Settings > Email: emails that have not gone out yet, refreshed every minute, and "send all again". */
export function useEmailOutbox() {
    const qc = useQueryClient();
    const query = useQuery({
        queryKey: KEY,
        queryFn: async () => (await api.get('/settings/mail/outbox')).data as EmailOutbox,
        refetchInterval: 60_000,
    });
    const resend = useMutation({
        mutationFn: async () => (await api.post('/settings/mail/outbox/resend')).data as { notifications: number; otherMail: number },
        onSuccess: (r) => {
            const total = r.notifications + r.otherMail;
            toast.success(total ? `${total} email dikirim ulang sekarang` : 'Tidak ada email yang perlu dikirim ulang');
            void qc.invalidateQueries({ queryKey: KEY });
        },
        onError: () => toast.error('Gagal mengirim ulang email'),
    });
    return { data: query.data, isLoading: query.isLoading, isError: query.isError, resend };
}

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { NOTIFIER_ORIGIN, NOTIFY_URL } from './webhookModel';

export type NotifierState = 'checking' | 'on' | 'off';

/** Health check and test send to SJA Notifier on this PC (localhost port 19876). */
export function useNotifier() {
    const [state, setState] = useState<NotifierState>('checking');
    const [version, setVersion] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const check = useCallback(async (announce = false) => {
        setState('checking');
        try {
            const res = await fetch(`${NOTIFIER_ORIGIN}/health`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2000) });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json().catch(() => ({}));
            setVersion(data?.version ?? null);
            setState('on');
            if (announce) toast.success('SJA Notifier terhubung di komputer ini');
        } catch {
            setState('off');
            if (announce) toast.error('SJA Notifier belum berjalan di komputer ini');
        }
    }, []);

    useEffect(() => { void check(); }, [check]);

    const send = async (payload: object) => {
        setSending(true);
        try {
            const res = await fetch(NOTIFY_URL, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload), signal: AbortSignal.timeout(4000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            setState('on');
            toast.success('Notifikasi uji terkirim ke desktop');
        } catch {
            setState('off');
            toast.error('Gagal mengirim ke SJA Notifier', { description: 'Pastikan aplikasinya sudah berjalan di tray Windows.' });
        } finally {
            setSending(false);
        }
    };

    return { state, version, sending, check: () => check(true), send };
}

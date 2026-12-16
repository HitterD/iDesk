import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getDesktopNotifierPreference, setDesktopNotifierPreference, type DesktopDisplayMode } from '@/lib/desktopNotifier';

/** Local control port of SJA Desktop Notifier (session, test and display settings). */
const NOTIFIER_CONTROL = 'http://127.0.0.1:18399';

export type NotifierScenario = 'created' | 'assigned' | 'sla' | 'reply' | 'hardware';

const SCENARIO_LABELS: Record<NotifierScenario, string> = {
    created: '1. Tiket Baru Masuk (#TKT-2026-1042)',
    assigned: '2. Tiket Ditugaskan ke Agent (#TKT-2026-0988)',
    sla: '3. Peringatan SLA Urgent (#TKT-2026-0955)',
    reply: '4. Balasan Pesan Chat (#TKT-2026-1042)',
    hardware: '5. Approval Hardware (#HW-2026-041)',
};

const MODE_LABELS: Record<DesktopDisplayMode, string> = {
    both: 'Keduanya (Toast + Popup)',
    toast: 'Hanya Windows Toast',
    popup: 'Hanya Popup Window',
};

/**
 * State of SJA Desktop Notifier on this computer: whether it answers, the chosen display
 * mode, and a test that pops a sample notification. Shared by the banner and Settings.
 */
export function useDesktopNotifier() {
    const [isActive, setIsActive] = useState<boolean | null>(null);
    const [isTesting, setIsTesting] = useState(false);
    const [pref, setPref] = useState(getDesktopNotifierPreference());

    useEffect(() => {
        let isMounted = true;
        fetch(`${NOTIFIER_CONTROL}/health`, { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(1500) })
            .then(async (res) => {
                if (!res.ok || !isMounted) return;
                setIsActive(true);
                const health = await res.json();
                if (health?.defaultDisplayMode) setPref((p) => ({ ...p, mode: health.defaultDisplayMode as DesktopDisplayMode }));
            })
            .catch(() => { if (isMounted) setIsActive(false); });
        return () => { isMounted = false; };
    }, []);

    const selectMode = async (mode: DesktopDisplayMode) => {
        setPref((prev) => ({ ...prev, mode }));
        await setDesktopNotifierPreference({ mode });
        toast.success(`Preferensi Desktop: ${MODE_LABELS[mode]} Disimpan`, {
            description: 'Notifikasi iDesk yang masuk akan muncul secara otomatis sesuai mode pilihan Anda.',
        });
    };

    const sendScenario = async (scenario: NotifierScenario, mode: DesktopDisplayMode = 'both') => {
        setIsTesting(true);
        try {
            const origin = typeof window !== 'undefined' ? window.location.origin : '';
            const res = await fetch(`${NOTIFIER_CONTROL}/test?scenario=${scenario}&display=${mode}&baseUrl=${encodeURIComponent(origin)}`, {
                method: 'GET', signal: AbortSignal.timeout(3000),
            });
            if (!res.ok) throw new Error('Gagal memicu test.');
            setIsActive(true);
            toast.success('Notifikasi iDesk Terkirim!', {
                description: `${SCENARIO_LABELS[scenario]} sedang tampil di monitor Anda dengan Logo Resmi iDesk & tombol tindak lanjut web.`,
            });
        } catch {
            setIsActive(false);
            toast.error('SJA Notifier belum aktif di komputer Anda', {
                description: 'Pastikan aplikasi telah dibuka dan ikon SJA muncul di taskbar tray pojok kanan bawah.',
            });
        } finally {
            setIsTesting(false);
        }
    };

    const downloadUrl = `${import.meta.env.VITE_API_URL || ''}/v1/notifications/desktop-app/download`;
    return { isActive, isTesting, pref, selectMode, sendScenario, sendQuickTest: () => sendScenario('created', pref.mode), downloadUrl };
}

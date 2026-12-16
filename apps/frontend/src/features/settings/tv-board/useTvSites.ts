import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { RingtoneSlot, Site } from './tvModel';

/** Sites with their TV settings; every action replaces the one site it changed. */
export function useTvSites() {
    const [sites, setSites] = useState<Site[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState<string | null>(null);

    useEffect(() => {
        api.get('/sites')
            .then((res) => setSites(Array.isArray(res.data) ? res.data : []))
            .catch(() => toast.error('Gagal memuat daftar site'))
            .finally(() => setLoading(false));
    }, []);

    const replace = (u: Site) => setSites((prev) => prev.map((s) => (s.id === u.id ? u : s)));
    const run = async (id: string, fn: () => Promise<void>, fail: string) => {
        setBusyId(id);
        try { await fn(); } catch { toast.error(fail); } finally { setBusyId(null); }
    };
    const patch = (id: string, body: Partial<Site>, ok: string, fail: string) =>
        run(id, async () => { replace((await api.patch(`/sites/${id}`, body)).data); toast.success(ok); }, fail);

    return {
        sites, loading, busyId,
        newToken: (id: string) => run(id, async () => {
            const { data } = await api.post(`/sites/${id}/tv-token`);
            setSites((prev) => prev.map((s) => (s.id === id ? { ...s, tvToken: data.tvToken } : s)));
            toast.success('Link TV board dibuat');
        }, 'Gagal membuat link'),
        revoke: (id: string) => run(id, async () => {
            await api.delete(`/sites/${id}/tv-token`);
            setSites((prev) => prev.map((s) => (s.id === id ? { ...s, tvToken: null } : s)));
            toast.success('Link TV board dicabut');
        }, 'Gagal mencabut link'),
        upload: (id: string, slot: RingtoneSlot, file: File) => run(id, async () => {
            const form = new FormData();
            form.append('file', file);
            form.append('slot', slot);
            replace((await api.post(`/sites/${id}/tv-ringtone`, form)).data);
            toast.success('Suara diunggah');
        }, 'Gagal mengunggah suara. Pastikan file audio dan maksimal 5 MB.'),
        clear: (id: string, slot: RingtoneSlot) => run(id, async () => {
            replace((await api.delete(`/sites/${id}/tv-ringtone/${slot}`)).data);
            toast.success('Suara kustom dihapus, kembali ke bawaan');
        }, 'Gagal menghapus suara'),
        setTheme: (id: string, tvTheme: 'light' | 'dark') => patch(id, { tvTheme }, tvTheme === 'dark' ? 'Tema board: gelap' : 'Tema board: terang', 'Gagal menyimpan tema'),
        setDevTickets: (id: string, v: boolean) => patch(id, { tvShowsDevTickets: v }, v ? 'Board menampilkan tiket tim Dev semua site' : 'Board hanya menampilkan tiket Support site ini', 'Gagal menyimpan pengaturan board'),
        setClosing: (id: string, closingTime: string) => patch(id, { closingTime: closingTime || null }, 'Jam pulang disimpan', 'Gagal menyimpan jam pulang'),
    };
}

export async function copyText(text: string) {
    try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else {
            const el = document.createElement('textarea');
            el.value = text;
            el.style.position = 'fixed';
            el.style.left = '-9999px';
            document.body.appendChild(el);
            el.select();
            const ok = document.execCommand('copy');
            el.remove();
            if (!ok) throw new Error('copy failed');
        }
        toast.success('Link disalin');
    } catch {
        toast.error('Gagal menyalin link. Salin manual.');
    }
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import api from '@/lib/api';
import type { NoteSession } from './types';

const HEARTBEAT_MS = 15_000;
export const LEASE_BUSY_MESSAGE = 'Dokumen sedang diedit anggota lain. Anda tetap bisa membaca; coba lagi setelah selesai.';
const LEASE_LOST_MESSAGE = 'Sesi edit berakhir. Salin perubahan Anda, lalu buka ulang catatan sebelum melanjutkan.';
const SAVE_FAILED_MESSAGE = 'Simpan gagal karena sesi edit berubah. Salin perubahan Anda sebelum memuat ulang.';

interface Live { base: string; sessionId: string; version: number }

/**
 * Single-writer edit lease for a note document. `acquire` claims it when the user starts
 * editing; `save` writes under it and then releases it so other members can edit. Concurrent
 * acquire calls share one request (the server refuses a second lease for the same note).
 */
export function useNoteLease() {
    const [holding, setHolding] = useState(false);
    const [error, setError] = useState('');
    const live = useRef<Live | null>(null);
    const pending = useRef<{ base: string; promise: Promise<Live | null> } | null>(null);

    const acquire = useCallback((base: string): Promise<Live | null> => {
        if (live.current?.base === base) return Promise.resolve(live.current);
        if (pending.current?.base === base) return pending.current.promise;
        const promise = api.post<NoteSession>(`${base}/lease`).then(({ data }) => {
            live.current = { base, sessionId: data.sessionId, version: data.contentVersion };
            setHolding(true); setError('');
            return live.current;
        }).catch(() => { setError(LEASE_BUSY_MESSAGE); return null; })
            .finally(() => { pending.current = null; });
        pending.current = { base, promise };
        return promise;
    }, []);

    const release = useCallback(async () => {
        const current = live.current;
        live.current = null; setHolding(false);
        if (current) await api.post(`${current.base}/lease/release`, { sessionId: current.sessionId })
            .catch(() => console.warn('Sesi edit catatan akan kedaluwarsa otomatis.'));
    }, []);

    useEffect(() => {
        if (!holding) return;
        const timer = setInterval(() => {
            const current = live.current;
            if (!current) return;
            void api.post(`${current.base}/lease/heartbeat`, { sessionId: current.sessionId }).catch(() => {
                live.current = null; setHolding(false); setError(LEASE_LOST_MESSAGE);
            });
        }, HEARTBEAT_MS);
        return () => clearInterval(timer);
    }, [holding]);

    useEffect(() => () => { void release(); }, [release]);

    /** Saves under the lease (claiming one first when needed), then releases it. Throws on failure. */
    const save = useCallback(async (base: string, document: JSONContent) => {
        const current = await acquire(base);
        if (!current) throw new Error(LEASE_BUSY_MESSAGE);
        try {
            const { data } = await api.put<{ contentVersion: number }>(`${base}/document`,
                { sessionId: current.sessionId, expectedVersion: current.version, document });
            current.version = data.contentVersion;
        } catch (failure) {
            setError(SAVE_FAILED_MESSAGE);
            throw failure;
        }
        await release();
    }, [acquire, release]);

    return { holding, error, acquire, save, clearError: () => setError('') };
}

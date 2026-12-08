import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import api from '@/lib/api';
import type { NoteSession } from './types';

const HEARTBEAT_MS = 15_000;
export const LEASE_BUSY_MESSAGE = 'Dokumen sedang diedit anggota lain. Anda tetap bisa membaca; coba lagi setelah selesai.';
export const LEASE_CONFLICT_MESSAGE = 'Catatan telah diperbarui anggota lain. Salin perubahan Anda, lalu muat ulang sebelum menyimpan.';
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
    const errorRef = useRef('');
    const live = useRef<Live | null>(null);
    const pending = useRef<{ base: string; promise: Promise<Live | null> } | null>(null);

    const updateError = useCallback((message: string) => {
        errorRef.current = message;
        setError(message);
    }, []);

    const release = useCallback(async () => {
        const current = live.current;
        live.current = null; setHolding(false);
        if (current) await api.post(`${current.base}/lease/release`, { sessionId: current.sessionId })
            .catch(() => console.warn('Sesi edit catatan akan kedaluwarsa otomatis.'));
    }, []);

    const acquire = useCallback(async (base: string, expectedVersion?: number): Promise<Live | null> => {
        if (expectedVersion === undefined) {
            updateError(LEASE_CONFLICT_MESSAGE);
            return null;
        }
        if (live.current?.base === base) {
            if (live.current.version !== expectedVersion) {
                await release();
                updateError(LEASE_CONFLICT_MESSAGE);
                return null;
            }
            return live.current;
        }
        if (pending.current?.base === base) {
            const existing = await pending.current.promise;
            if (existing && existing.version !== expectedVersion) {
                await release();
                updateError(LEASE_CONFLICT_MESSAGE);
                return null;
            }
            return existing;
        }
        const promise = api.post<NoteSession>(`${base}/lease`).then(async ({ data }) => {
            if (data.contentVersion !== expectedVersion) {
                await api.post(`${base}/lease/release`, { sessionId: data.sessionId }).catch(() => undefined);
                updateError(LEASE_CONFLICT_MESSAGE);
                return null;
            }
            live.current = { base, sessionId: data.sessionId, version: data.contentVersion };
            setHolding(true); updateError('');
            return live.current;
        }).catch(() => { updateError(LEASE_BUSY_MESSAGE); return null; })
            .finally(() => { pending.current = null; });
        pending.current = { base, promise };
        return promise;
    }, [release, updateError]);

    useEffect(() => {
        if (!holding) return;
        const timer = setInterval(() => {
            const current = live.current;
            if (!current) return;
            void api.post(`${current.base}/lease/heartbeat`, { sessionId: current.sessionId }).catch(() => {
                live.current = null; setHolding(false); updateError(LEASE_LOST_MESSAGE);
            });
        }, HEARTBEAT_MS);
        return () => clearInterval(timer);
    }, [holding, updateError]);

    useEffect(() => () => { void release(); }, [release]);

    /** Saves under the lease (claiming one first when needed), then releases it. Throws on failure. */
    const save = useCallback(async (base: string, document: JSONContent, expectedVersion?: number): Promise<number> => {
        if (expectedVersion === undefined) {
            updateError(LEASE_CONFLICT_MESSAGE);
            throw new Error(LEASE_CONFLICT_MESSAGE);
        }
        const current = await acquire(base, expectedVersion);
        if (!current) throw new Error(errorRef.current || LEASE_BUSY_MESSAGE);
        if (current.version !== expectedVersion) {
            await release();
            updateError(LEASE_CONFLICT_MESSAGE);
            throw new Error(LEASE_CONFLICT_MESSAGE);
        }
        let nextVersion: number;
        try {
            const { data } = await api.put<{ contentVersion: number }>(`${base}/document`,
                { sessionId: current.sessionId, expectedVersion, document });
            nextVersion = data.contentVersion;
            current.version = nextVersion;
        } catch (failure) {
            updateError(SAVE_FAILED_MESSAGE);
            throw failure;
        }
        await release();
        return nextVersion;
    }, [acquire, release, updateError]);

    return { holding, error, acquire, save, clearError: () => updateError('') };
}

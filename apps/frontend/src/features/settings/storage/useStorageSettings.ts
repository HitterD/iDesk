import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { CleanupPreview, CleanupRange, ImageCompressionPreview, ImageCompressionResult, StorageSettings, StorageStats } from './storageModel';
import { compressionOf, formatBytes } from './storageModel';

const KEY = ['storage-settings'];

/** Server settings plus a local draft; dirty when the draft differs. */
export function useStorageSettings() {
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: KEY,
        queryFn: async () => (await api.get('/settings/storage')).data as { settings: StorageSettings; stats: StorageStats },
    });
    const server = query.data?.settings;
    const [draft, setDraft] = useState<StorageSettings | null>(null);
    useEffect(() => { if (server) setDraft(server); }, [server]);
    const isDirty = Boolean(server && draft && JSON.stringify(server) !== JSON.stringify(draft));

    const save = useMutation({
        mutationFn: async (next: StorageSettings) => (await api.patch('/settings/storage', next)).data,
        onSuccess: () => { toast.success('Pengaturan penyimpanan disimpan'); void queryClient.invalidateQueries({ queryKey: KEY }); },
        onError: () => toast.error('Gagal menyimpan pengaturan'),
    });
    return {
        stats: query.data?.stats, draft, setDraft, isDirty, isLoading: query.isLoading, isFetching: query.isFetching,
        refetch: query.refetch, reset: () => server && setDraft(server), save,
    };
}

/** Preview then delete; the preview closes itself once the delete succeeds. */
export function useCleanup() {
    const queryClient = useQueryClient();
    const preview = useMutation({
        mutationFn: async (range: CleanupRange) => (await api.post('/settings/storage/preview', range)).data as CleanupPreview,
        onError: () => toast.error('Gagal memuat pratinjau pembersihan'),
    });
    const execute = useMutation({
        mutationFn: async (range: CleanupRange) => (await api.post('/settings/storage/cleanup', range)).data,
        onSuccess: (data) => {
            const r = data.result;
            toast.success(`Selesai: ${r.attachments.deleted} lampiran, ${r.notes.deleted} catatan, ${r.discussions.deleted} diskusi dihapus`);
            preview.reset();
            void queryClient.invalidateQueries({ queryKey: KEY });
        },
        onError: () => toast.error('Pembersihan gagal'),
    });
    return { preview, execute };
}

export function useCompression(settings: StorageSettings | null) {
    const queryClient = useQueryClient();
    const c = settings ? compressionOf(settings) : null;
    const body = () => ({ olderThanDays: c?.retentionDays, onlyResolvedTickets: c?.onlyResolvedTickets });
    const preview = useMutation({
        mutationFn: async () => (await api.post('/settings/storage/compress/preview', body())).data.preview as ImageCompressionPreview,
        onError: () => toast.error('Gagal memuat pratinjau kompresi gambar'),
    });
    const execute = useMutation({
        mutationFn: async () =>
            (await api.post('/settings/storage/compress/execute', { ...body(), quality: c?.quality, maxWidth: c?.maxWidth })).data.result as ImageCompressionResult,
        onSuccess: (r) => {
            toast.success(`${r.compressedCount} gambar dikompres ke WebP, hemat ${formatBytes(r.freedBytes)} (${r.savingsPercentage}%)`);
            preview.reset();
            void queryClient.invalidateQueries({ queryKey: KEY });
        },
        onError: () => toast.error('Kompresi gambar gagal'),
    });
    return { preview, execute };
}

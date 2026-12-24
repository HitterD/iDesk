import { useState } from 'react';
import api from '@/lib/api';
import { useFetchedPdf } from '@/lib/pdf/useFetchedPdf';

export interface DocumentPreview { data: ArrayBuffer | null; fileName: string | null; error: boolean; retry: () => void }

/** Loads one version's PDF bytes for the canvas preview (and the Unduh / Cetak buttons) of the Dokumen tab. */
export function useDocumentPreview(ticketId: string, version: number | undefined, enabled: boolean): DocumentPreview {
    const [attempt, setAttempt] = useState(0);
    const key = enabled && version !== undefined ? `${ticketId}:${version}:${attempt}` : null;
    const loaded = useFetchedPdf(key, () => api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' }));
    return { ...loaded, retry: () => setAttempt((n) => n + 1) };
}

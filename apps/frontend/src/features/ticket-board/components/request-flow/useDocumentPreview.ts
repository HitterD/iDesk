import api from '@/lib/api';
import { useFetchedPdf } from '@/lib/pdf/useFetchedPdf';

export interface DocumentPreview { data: ArrayBuffer | null; fileName: string | null; error: boolean }

/** Loads the latest version's PDF bytes for the canvas preview (and the Unduh / Cetak buttons) of the Dokumen tab. */
export function useDocumentPreview(ticketId: string, version: number | undefined, enabled: boolean): DocumentPreview {
    const key = enabled && version !== undefined ? `${ticketId}:${version}` : null;
    return useFetchedPdf(key, () => api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' }));
}

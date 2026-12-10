import { useEffect, useState } from 'react';
import { fileNameFromDisposition, headerOf } from './downloadFile';

export interface FetchedPdf { data: ArrayBuffer | null; fileName: string | null; error: boolean }

/**
 * Loads a PDF from `request` as bytes (`arrayBuffer`) plus the server's tidy file name. `key` null = do nothing.
 * A result of another key reads as still loading, so a stale version never shows.
 */
export function useFetchedPdf(key: string | null, request: () => Promise<{ data: unknown; headers?: unknown }>): FetchedPdf {
    const [loaded, setLoaded] = useState<(FetchedPdf & { key: string }) | null>(null);
    useEffect(() => {
        if (!key) return undefined;
        let cancelled = false;
        request()
            .then(async (response) => {
                const blob = response.data instanceof Blob ? response.data : new Blob([response.data as BlobPart], { type: 'application/pdf' });
                const data = await blob.arrayBuffer();
                if (cancelled) return;
                setLoaded({ key, data, fileName: fileNameFromDisposition(headerOf(response.headers, 'content-disposition')), error: false });
            })
            .catch(() => { if (!cancelled) setLoaded({ key, data: null, fileName: null, error: true }); });
        return () => { cancelled = true; };
        // `request` is rebuilt every render; the key alone decides when to fetch again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return key && loaded?.key === key ? loaded : { data: null, fileName: null, error: false };
}


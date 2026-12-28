import { useEffect, useRef, useState } from 'react';
import api from '@/lib/api';
import { headerOf } from '@/lib/pdf/downloadFile';
import { readSignedForm, type SignedFormReading } from './formPosition/readSignedForm';
import type { StoredSource } from './formSources';

/** Why the server made two pages (backend `TwoPageReason`). */
export type TwoPageReason =
    | 'CHOSEN' | 'NO_POSITION' | 'TILT' | 'PERSPECTIVE' | 'POSITION_INVALID' | 'NUMBER_POSITION' | 'TEXT_TOO_LONG' | 'DIGITALLY_SIGNED' | 'PERIOD_DIFFERS' | 'PAPER_END_UNKNOWN' | 'SIGNED_LATER';

const REASON_TEXT: Partial<Record<TwoPageReason, string>> = {
    TEXT_TOO_LONG: 'Isian terlalu panjang untuk kolom di form. Dipakai versi 2 halaman.',
    DIGITALLY_SIGNED: 'Form ini bertanda tangan digital dan tidak boleh ditulisi. Dipakai versi 2 halaman.',
    PERIOD_DIFFERS: 'Tanggal berakhir berbeda dari form. Dipakai versi 2 halaman.',
    SIGNED_LATER: 'Ada TTD di aplikasi yang belum ada di form ini. Dipakai versi 2 halaman.',
    PAPER_END_UNKNOWN: 'Isi tanggal berakhir yang tertulis di form.',
};
const NOT_READABLE = 'Form terlalu miring atau terpotong. Dipakai versi 2 halaman.';

/** The line above the preview; nothing when ICT chose two pages, or the scan itself is used. */
export const twoPageNote = (reason: TwoPageReason | null): string | null =>
    (reason === null || reason === 'CHOSEN' ? null : REASON_TEXT[reason] ?? NOT_READABLE);

const fetchBytes = async (url: string, params?: Record<string, unknown>): Promise<{ data: ArrayBuffer; mimeType: string }> => {
    const response = await api.get(url, { params, responseType: 'arraybuffer' });
    return { data: response.data as ArrayBuffer, mimeType: (headerOf(response.headers, 'content-type') ?? '').split(';')[0] };
};

const NOTHING_TO_READ: SignedFormReading = { qr: null };

/** Reads the chosen form once per form: where its cells are and what its QR says. Null while it is being read. */
export function useSignedFormReading(ticketId: string, source: StoredSource | null, withAccess: boolean): { reading: SignedFormReading | null; failed: boolean; retry: () => void } {
    const [state, setState] = useState<{ key: string; reading: SignedFormReading | null; failed: boolean } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const key = source ? `${source.key}:${attempt}` : null;
    useEffect(() => {
        if (!source || !key || source.kind === 'system') return undefined;
        let current = true;
        (async () => {
            try {
                const files = source.kind === 'scan'
                    ? [await fetchBytes(`/request-flow/${ticketId}/document/scan`, { v: source.version })]
                    : await Promise.all(source.files.map((f) => fetchBytes(`/request-flow/${ticketId}/signed-form/${source.uploadId}/files/${f.id}`)));
                const reading = await readSignedForm(files, withAccess);
                if (current) setState({ key, reading, failed: false });
            } catch {
                if (current) setState({ key, reading: null, failed: true });
            }
        })();
        return () => { current = false; };
        // The key names the form; the source object is rebuilt on every refetch.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, ticketId, withAccess]);
    if (source?.kind === 'system') return { reading: NOTHING_TO_READ, failed: false, retry: () => undefined };
    const mine = state && state.key === key ? state : null;
    return { reading: mine?.reading ?? null, failed: Boolean(mine?.failed), retry: () => setAttempt((n) => n + 1) };
}

export interface FinalPreview { data: ArrayBuffer; form: 'OVERLAY' | 'TWO_PAGE' | 'SYSTEM'; reason: TwoPageReason | null }
type PreviewState = { status: 'idle' | 'loading' } | { status: 'ready'; preview: FinalPreview } | { status: 'error'; message: string | null };

const TYPING_PAUSE_MS = 600;

/** The refusal's own words; the answer of this endpoint is bytes, also when it is an error. */
function refusalOf(err: unknown): string | null {
    const response = (err as { response?: { status?: number; data?: unknown } }).response;
    if (!response || (response.status ?? 500) >= 500) return null;
    try {
        const { message } = JSON.parse(new TextDecoder().decode(response.data as ArrayBuffer)) as { message?: string | string[] };
        return (Array.isArray(message) ? message.join(', ') : message) ?? null;
    } catch { return null; }
}

/**
 * The final document as the server would make it now, asked again after ICT stops typing. `body` null = not enough to
 * show yet. The last picture stays visible while the next one is made, but only `ready` may be saved.
 */
export function useFinalPreview(ticketId: string, body: Record<string, unknown> | null): { state: PreviewState; shown: FinalPreview | null; retry: () => void } {
    const key = body ? JSON.stringify(body) : null;
    const [result, setResult] = useState<{ key: string; state: PreviewState } | null>(null);
    const [shown, setShown] = useState<FinalPreview | null>(null);
    const [attempt, setAttempt] = useState(0);
    const first = useRef(true);
    useEffect(() => {
        if (!key) return undefined;
        const abort = new AbortController();
        const timer = window.setTimeout(async () => {
            first.current = false;
            try {
                const response = await api.post(`/request-flow/${ticketId}/final-document/preview`, JSON.parse(key), { responseType: 'arraybuffer', signal: abort.signal, skipToast: true });
                const form = headerOf(response.headers, 'x-document-form');
                const preview: FinalPreview = {
                    data: response.data as ArrayBuffer,
                    form: form === 'OVERLAY' || form === 'SYSTEM' ? form : 'TWO_PAGE',
                    reason: (headerOf(response.headers, 'x-two-page-reason') as TwoPageReason | undefined) ?? null,
                };
                if (abort.signal.aborted) return;
                setShown(preview);
                setResult({ key, state: { status: 'ready', preview } });
            } catch (err) {
                if (abort.signal.aborted) return;
                setShown(null);
                setResult({ key, state: { status: 'error', message: refusalOf(err) } });
            }
        }, first.current ? 0 : TYPING_PAUSE_MS);
        return () => { abort.abort(); window.clearTimeout(timer); };
    }, [key, ticketId, attempt]);
    const state: PreviewState = !key ? { status: 'idle' } : result?.key === key ? result.state : { status: 'loading' };
    return { state, shown: key ? shown : null, retry: () => { setResult(null); setAttempt((n) => n + 1); } };
}

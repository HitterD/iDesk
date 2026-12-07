import { useEffect, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import api from '@/lib/api';
import type { EformKind } from './eformRules';

interface EformPdfPreviewCardProps {
    kind: EformKind;
    payload: Record<string, unknown>;
}

/**
 * Live draft PDF preview for the simple wet-signature flow: fetches an in-memory PDF from the
 * current form inputs, renders pages onto canvas via pdfjs-dist, and lets the user print/download.
 */
export function EformPdfPreviewCard({ kind, payload }: EformPdfPreviewCardProps) {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [pageCount, setPageCount] = useState(0);
    const canvasHostRef = useRef<HTMLDivElement>(null);
    const urlRef = useRef<string | null>(null);
    const payloadKey = JSON.stringify(payload);

    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setLoading(true);
            setError('');
            try {
                const res = await api.post('/request-flow/eform/preview-pdf', JSON.parse(payloadKey), { responseType: 'blob' });
                if (cancelled) return;
                const blob = res?.data instanceof Blob ? res.data : new Blob([res?.data ?? ''], { type: 'application/pdf' });
                if (urlRef.current) URL.revokeObjectURL(urlRef.current);
                const nextUrl = URL.createObjectURL(blob);
                urlRef.current = nextUrl;
                setBlobUrl(nextUrl);

                const host = canvasHostRef.current;
                if (host && typeof blob.arrayBuffer === 'function') {
                    try {
                        const pdfjs = await import('pdfjs-dist');
                        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
                        const doc = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise;
                        if (cancelled) return;
                        setPageCount(doc.numPages);
                        host.innerHTML = '';
                        for (let p = 1; p <= doc.numPages; p++) {
                            const page = await doc.getPage(p);
                            const baseVp = page.getViewport({ scale: 1 });
                            const targetWidth = Math.min(680, Math.max(300, host.clientWidth - 28 || 640));
                            const scale = targetWidth / baseVp.width;
                            const vp = page.getViewport({ scale });
                            const canvas = document.createElement('canvas');
                            canvas.width = Math.round(vp.width);
                            canvas.height = Math.round(vp.height);
                            canvas.className = 'pv-canvas';
                            const ctx = canvas.getContext('2d');
                            if (ctx) {
                                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                            }
                            if (!cancelled) host.appendChild(canvas);
                        }
                    } catch {
                        // In headless/test environments without canvas/worker, download link still works.
                    }
                }
            } catch {
                if (!cancelled) setError('Pratinjau PDF belum dapat dimuat.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 350);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [payloadKey]);

    useEffect(() => () => {
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    }, []);

    const downloadPdf = () => {
        if (!blobUrl) return;
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `EForm-${kind}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const printPdf = () => {
        if (!blobUrl) return;
        const win = window.open(blobUrl, '_blank', 'noopener');
        win?.addEventListener('load', () => win.print());
    };

    const approverHint = kind === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';

    return (
        <>
            <div className="pv-head">
                <div>
                    <b>Form ini terisi otomatis dari isian Anda</b>
                    <small>Pratinjau belum bernomor. Setelah dikirim, cetak PDF bernomor dari tiket, mintakan tanda tangan {approverHint}, lalu unggah.</small>
                </div>
                <div className="pv-btns">
                    <button type="button" className="req-btn" disabled={!blobUrl} onClick={printPdf}>
                        <Printer size={15} aria-hidden="true" /> Cetak
                    </button>
                    <button type="button" className="req-btn req-btn--primary req-btn--efb" disabled={!blobUrl} onClick={downloadPdf}>
                        <Download size={15} aria-hidden="true" /> Unduh PDF
                    </button>
                </div>
            </div>
            <div className="pv-frame" aria-busy={loading}>
                {loading && !blobUrl && <p className="sp-hint">Membuat pratinjau form PDF…</p>}
                {error && <p className="sp-hint" role="status">{error}</p>}
                <div ref={canvasHostRef} className="pv-pages" aria-label="Pratinjau PDF E-Form" />
                {blobUrl && !pageCount && !error && (
                    <a href={blobUrl} download={`EForm-${kind}.pdf`} className="sp-hint">
                        PDF siap diunduh (`EForm-{kind}.pdf`)
                    </a>
                )}
            </div>
        </>
    );
}

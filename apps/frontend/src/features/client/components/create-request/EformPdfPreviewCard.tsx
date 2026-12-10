import { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { fileNameFromDisposition, headerOf, saveBlobAs } from '@/lib/pdf/downloadFile';
import { eformFileName } from '@/lib/pdf/eformFileName';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { printPdfData } from '@/lib/pdf/printPdf';
import type { EformKind } from './eformRules';

interface EformPdfPreviewCardProps {
    kind: EformKind;
    payload: Record<string, unknown>;
}

const DEBOUNCE_MS = 350;

/**
 * Live draft PDF preview for the simple wet-signature flow: fetches an in-memory PDF from the current form inputs
 * and draws it with the shared pdfjs viewer; Unduh / Cetak work from the same bytes (no browser PDF plugin).
 */
export function EformPdfPreviewCard({ kind, payload }: EformPdfPreviewCardProps) {
    const [data, setData] = useState<ArrayBuffer | null>(null);
    const [fileName, setFileName] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const payloadKey = JSON.stringify(payload);

    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setLoading(true);
            setError('');
            try {
                const res = await api.post('/request-flow/eform/preview-pdf', JSON.parse(payloadKey), { responseType: 'blob' });
                const blob = res?.data instanceof Blob ? res.data : new Blob([res?.data ?? ''], { type: 'application/pdf' });
                const bytes = await blob.arrayBuffer();
                if (cancelled) return;
                setData(bytes);
                setFileName(fileNameFromDisposition(headerOf(res?.headers, 'content-disposition')));
            } catch {
                if (!cancelled) setError('Pratinjau PDF belum dapat dimuat.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, DEBOUNCE_MS);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [payloadKey]);

    const name = fileName ?? eformFileName({ formType: kind });
    const downloadPdf = () => { if (data) saveBlobAs(data, name); };
    const printPdf = () => { if (data) void printPdfData(data).catch(() => toast.error('Gagal mencetak pratinjau')); };
    const approverHint = kind === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';

    return (
        <>
            <div className="pv-head">
                <div>
                    <b>Form ini terisi otomatis dari isian Anda</b>
                    <small>Pratinjau belum bernomor. Setelah dikirim, cetak PDF bernomor dari tiket, mintakan tanda tangan {approverHint}, lalu unggah.</small>
                </div>
                <div className="pv-btns">
                    <button type="button" className="req-btn" disabled={!data} onClick={printPdf}>
                        <Printer size={15} aria-hidden="true" /> Cetak
                    </button>
                    <button type="button" className="req-btn req-btn--primary req-btn--efb" disabled={!data} onClick={downloadPdf}>
                        <Download size={15} aria-hidden="true" /> Unduh PDF
                    </button>
                </div>
            </div>
            <div className="pv-frame" aria-busy={loading}>
                {loading && !data && <p className="sp-hint">Membuat pratinjau form PDF…</p>}
                {error && <p className="sp-hint" role="status">{error}</p>}
                {data && <PdfCanvasViewer data={data} label="Pratinjau PDF E-Form" />}
            </div>
        </>
    );
}

import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { saveResponse } from '@/lib/pdf/downloadFile';
import { TicketActionDialog } from '../../ticket-detail/TicketActionDialog';
import '../signed-form-resolve.css';

interface ScanViewerDialogProps {
    ticketId: string;
    version: number;
    onClose: () => void;
}

type Loaded = { kind: 'pdf'; data: ArrayBuffer } | { kind: 'image'; url: string } | { kind: 'error' } | null;

const scanUrl = (ticketId: string) => `/request-flow/${ticketId}/document/scan`;

/** The signed form an imported version came from, exactly as IT received it (PDF or picture), with Unduh. */
export function ScanViewerDialog({ ticketId, version, onClose }: ScanViewerDialogProps) {
    const [loaded, setLoaded] = useState<Loaded>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        let objectUrl: string | null = null;
        api.get(scanUrl(ticketId), { params: { v: version }, responseType: 'blob' })
            .then(async (res) => {
                const blob = res.data as Blob;
                if (cancelled) return;
                if (blob.type === 'application/pdf') setLoaded({ kind: 'pdf', data: await blob.arrayBuffer() });
                else {
                    objectUrl = URL.createObjectURL(blob);
                    setLoaded({ kind: 'image', url: objectUrl });
                }
            })
            .catch(() => { if (!cancelled) setLoaded({ kind: 'error' }); });
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [ticketId, version]);

    const download = async () => {
        setSaving(true);
        try {
            const res = await api.get(scanUrl(ticketId), { params: { v: version, download: 'true' }, responseType: 'blob' });
            saveResponse(res, `form-ttd-v${version}`, (res.data as Blob).type || 'application/octet-stream');
        } finally {
            setSaving(false);
        }
    };

    const title = `Form ber-TTD (dokumen v${version})`;
    return (
        <TicketActionDialog open onClose={onClose} title={title} className="sfr-dialog">
            <div className="ticket-action-inner req-dialog">
                <div><h2>{title}</h2><p className="req-dialog__intro">Berkas yang dipakai saat tanda tangan kertas diimpor.</p></div>
                <div className="req-dialog__body">
                    <div className="req-docpane__frame">
                        {loaded === null && <p aria-busy="true" className="req-muted"><Loader2 className="sfr-spin" aria-hidden="true" /> Memuat…</p>}
                        {loaded?.kind === 'pdf' && <PdfCanvasViewer data={loaded.data} label={title} />}
                        {loaded?.kind === 'image' && <img className="req-docpane__scan" src={loaded.url} alt={title} />}
                        {loaded?.kind === 'error' && <p role="alert" className="req-dialog__error">Berkas scan tidak bisa dimuat.</p>}
                    </div>
                </div>
                <div className="req-dialog__foot">
                    <button type="button" className="req-btn" onClick={onClose}>Tutup</button>
                    <button type="button" className="req-btn req-btn--primary req-btn--navy" onClick={() => void download()} disabled={saving || loaded?.kind === 'error'}>
                        <Download aria-hidden="true" />{saving ? 'Mengunduh…' : 'Unduh'}
                    </button>
                </div>
            </div>
        </TicketActionDialog>
    );
}

import { useEffect, useState } from 'react';
import { AlertCircle, Download, FileText, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { TicketActionDialog } from '../ticket-detail/TicketActionDialog';
import type { SignedUploadFileMeta } from '../request-flow/flowTypes';
import { downloadSignedFile, fetchSignedFile, isImageFile, isPdfFile } from './signedFormFiles';
import { fmtSize, originalOf } from './eformCardState';

interface SignedFormViewerDialogProps {
    ticketId: string;
    uploadId: string;
    /** The version's files; the first one opens unless `initialFileId` names another. */
    files: SignedUploadFileMeta[];
    initialFileId?: string;
    /** Shown as the heading, e.g. "Form ber-TTD v2". */
    title: string;
    onClose: () => void;
}

type Loaded =
    | { fileId: string; kind: 'pdf'; data: ArrayBuffer }
    | { fileId: string; kind: 'image'; url: string }
    | { fileId: string; kind: 'other' }
    | { fileId: string; kind: 'error' };

/**
 * Opens a signed form inside the ticket: PDFs are drawn with the shared pdfjs viewer (no browser PDF plugin, no new tab),
 * pictures as they are. Unduh saves the same file under its own name.
 */
export function SignedFormViewerDialog({ ticketId, uploadId, files, initialFileId, title, onClose }: SignedFormViewerDialogProps) {
    const [fileId, setFileId] = useState(initialFileId ?? files[0]?.id ?? '');
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [saving, setSaving] = useState(false);
    /** Bumped by Coba lagi to fetch the same file again. */
    const [attempt, setAttempt] = useState(0);
    const file = files.find((f) => f.id === fileId) ?? files[0];

    const fid = file?.id ?? '';
    const mimeType = file?.mimeType ?? '';
    const fileName = file?.fileName ?? '';

    // Keyed on the file's id and type, not the object: a refetched ticket must not reload the same form.
    useEffect(() => {
        if (!fid) return undefined;
        const meta = { mimeType, fileName };
        let cancelled = false;
        let objectUrl: string | null = null;
        if (!isPdfFile(meta) && !isImageFile(meta)) {
            setLoaded({ fileId: fid, kind: 'other' });
            return undefined;
        }
        fetchSignedFile(ticketId, uploadId, fid)
            .then(async (res) => {
                const blob = res.data instanceof Blob ? res.data : new Blob([res.data as BlobPart], { type: mimeType });
                if (isPdfFile(meta)) {
                    const data = await blob.arrayBuffer();
                    if (!cancelled) setLoaded({ fileId: fid, kind: 'pdf', data });
                    return;
                }
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setLoaded({ fileId: fid, kind: 'image', url: objectUrl });
            })
            .catch(() => { if (!cancelled) setLoaded({ fileId: fid, kind: 'error' }); });
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [ticketId, uploadId, fid, mimeType, fileName, attempt]);

    const retry = () => {
        setLoaded(null);
        setAttempt((n) => n + 1);
    };
    const original = file ? originalOf(file) : null;
    const download = async (target = file) => {
        if (!target) return;
        setSaving(true);
        try {
            await downloadSignedFile(ticketId, uploadId, target);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengunduh form ber-TTD'));
        } finally {
            setSaving(false);
        }
    };

    const current = loaded && file && loaded.fileId === file.id ? loaded : null;

    return (
        <TicketActionDialog open onClose={onClose} title={title} className="sfv-dialog">
            <div className="ticket-action-inner req-dialog sfv">
                <div>
                    <h2>{title}</h2>
                    <p className="req-dialog__intro sfv__name" title={file?.fileName}>
                        {file ? `${file.fileName} · ${fmtSize(file.sizeBytes)}` : 'Tidak ada file'}
                    </p>
                    {file?.numberUpdate && (
                        <p className="sfv__renum">Nomor dokumen diperbarui otomatis dari <b>{file.numberUpdate.from}</b> ke <b>{file.numberUpdate.to}</b>.</p>
                    )}
                    {files.length > 1 && (
                        <div className="sfv__files" role="tablist" aria-label="File dalam versi ini">
                            {files.map((f, idx) => (
                                <button key={f.id} type="button" role="tab" aria-selected={f.id === file?.id}
                                    className="sfv__file" onClick={() => setFileId(f.id)} title={f.fileName}>
                                    File {idx + 1}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
                <div className="sfv__body" aria-busy={!current}>
                    {!current && <p className="sfv__msg" role="status"><Loader2 aria-hidden="true" className="sfv__spin" /> Memuat form…</p>}
                    {current?.kind === 'pdf' && <PdfCanvasViewer data={current.data} label={`Pratinjau ${file?.fileName ?? 'form'}`} maxWidth={820} />}
                    {current?.kind === 'image' && <img src={current.url} alt={file?.fileName ?? 'Form ber-TTD'} className="sfv__img" />}
                    {current?.kind === 'other' && (
                        <p className="sp-hint sfv__msg"><FileText aria-hidden="true" /> File jenis ini tidak bisa ditampilkan di sini. Unduh untuk membukanya.</p>
                    )}
                    {current?.kind === 'error' && (
                        <div role="alert" className="sfv__msg sfv__msg--err">
                            <AlertCircle aria-hidden="true" />
                            <span>Form gagal dimuat. Coba lagi, atau unduh filenya.</span>
                            <button type="button" className="req-btn req-btn--sm" onClick={retry}><RefreshCw aria-hidden="true" /> Coba lagi</button>
                        </div>
                    )}
                </div>
                <div className="req-dialog__foot">
                    <button type="button" className="req-btn" onClick={onClose}>Tutup</button>
                    {original && (
                        <button type="button" className="req-btn" onClick={() => void download(original)} disabled={saving}>Unduh file asli</button>
                    )}
                    <button type="button" className="req-btn req-btn--primary req-btn--navy" onClick={() => void download()} disabled={!file || saving}>
                        <Download size={14} aria-hidden="true" /> {saving ? 'Mengunduh…' : 'Unduh'}
                    </button>
                </div>
            </div>
        </TicketActionDialog>
    );
}

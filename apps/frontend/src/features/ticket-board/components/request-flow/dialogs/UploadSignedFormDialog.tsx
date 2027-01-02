import { useEffect, useState } from 'react';
import { EformSignedUploadBox } from '@/features/client/components/create-request/EformSignedUploadBox';
import { SIGNING_METHODS_OTHER, SIGNING_METHODS_VPN_2027 } from '@/features/client/components/create-request/requestGuideConfig';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { FlowDialog } from './FlowDialog';

interface UploadSignedFormDialogProps {
    open: boolean;
    onClose: () => void;
    isReupload?: boolean;
    formType?: string;
    onSubmit: (files: File[]) => Promise<unknown> | void;
}

type PreviewItem = { kind: 'pdf'; name: string; data: ArrayBuffer } | { kind: 'image'; name: string; url: string } | null;

/**
 * Requester (or ICT on their behalf) uploads 1-3 signed E-Form files (PDF/JPG/PNG <= 10 MB).
 * Leads with digital signing (no print), then wet-ink print & scan, with preview before sending.
 */
export function UploadSignedFormDialog({
    open,
    onClose,
    isReupload = false,
    formType,
    onSubmit,
}: UploadSignedFormDialogProps) {
    const [files, setFiles] = useState<File[]>([]);
    const [preview, setPreview] = useState<PreviewItem>(null);
    const methods = formType === 'VPN' ? SIGNING_METHODS_VPN_2027 : SIGNING_METHODS_OTHER;

    useEffect(() => {
        const first = files[0];
        if (!first) { setPreview(null); return undefined; }
        let cancelled = false;
        let objectUrl: string | null = null;
        if (first.type === 'application/pdf' || /\.pdf$/i.test(first.name)) {
            void first.arrayBuffer().then((data) => {
                if (!cancelled) setPreview({ kind: 'pdf', name: first.name, data });
            });
        } else if (first.type.startsWith('image/')) {
            objectUrl = URL.createObjectURL(first);
            setPreview({ kind: 'image', name: first.name, url: objectUrl });
        } else {
            setPreview(null);
        }
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [files]);

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={isReupload ? 'Upload ulang form ber-TTD' : 'Upload form ber-TTD'}
            intro="Unggah form lengkap, bukan gambar tanda tangan saja. Versi lama tetap tersimpan."
            submitLabel="Kirim form ber-TTD"
            canSubmit={files.length > 0}
            onSubmit={async () => { await onSubmit(files); }}
        >
            <div className="gd-methods sf-create__methods">
                {methods.map((method) => (
                    <div key={method.title} className="gd-method">
                        <b>{method.title}</b>
                        <p>{method.body}</p>
                    </div>
                ))}
            </div>
            <EformSignedUploadBox files={files} onChange={setFiles} />
            {preview && (
                <div className="up-prev">
                    <b className="up-prev__cap">Pratinjau · {preview.name}</b>
                    <div className="pv-frame" style={{ maxHeight: 300 }}>
                        {preview.kind === 'pdf'
                            ? <PdfCanvasViewer data={preview.data} label={`Pratinjau ${preview.name}`} maxWidth={480} />
                            : <img src={preview.url} alt={`Pratinjau ${preview.name}`} style={{ maxWidth: '100%', maxHeight: 270, objectFit: 'contain' }} />}
                    </div>
                </div>
            )}
            <p className="req-dialog__hint">
                Pastikan semua tanda tangan di form serta tanggalnya terbaca. ICT akan memeriksa lalu memberi akses.
            </p>
        </FlowDialog>
    );
}

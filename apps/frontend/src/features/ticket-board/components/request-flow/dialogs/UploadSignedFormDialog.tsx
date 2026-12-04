import { useState } from 'react';
import { FlowDialog } from './FlowDialog';
import { EformSignedUploadBox } from '@/features/client/components/create-request/EformSignedUploadBox';

interface UploadSignedFormDialogProps {
    open: boolean;
    onClose: () => void;
    formType?: string;
    isReupload?: boolean;
    onSubmit: (files: File[]) => Promise<unknown>;
}

/** Requester (or ICT on their behalf) uploads 1-3 wet-signed E-Form files (PDF/JPG/PNG <= 10 MB). */
export function UploadSignedFormDialog({
    open,
    onClose,
    formType = 'VPN',
    isReupload = false,
    onSubmit,
}: UploadSignedFormDialogProps) {
    const [files, setFiles] = useState<File[]>([]);
    const approverHint = formType === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={isReupload ? 'Upload ulang form ber-TTD' : 'Upload form ber-TTD'}
            intro="Foto atau scan form yang sudah ditandatangani. Versi lama tetap tersimpan."
            submitLabel="Kirim form ber-TTD"
            canSubmit={files.length > 0}
            onSubmit={() => onSubmit(files)}
        >
            <EformSignedUploadBox
                files={files}
                onChange={setFiles}
                showSkipNotice={false}
                hint="PDF, JPG atau PNG · maksimal 3 file, masing-masing 10 MB"
            />
            <p className="req-dialog__hint">
                Pastikan tanda tangan {approverHint} serta tanggalnya terbaca. ICT akan memeriksa lalu memberi akses.
            </p>
        </FlowDialog>
    );
}

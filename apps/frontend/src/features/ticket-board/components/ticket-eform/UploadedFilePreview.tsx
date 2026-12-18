import React, { useEffect, useState } from 'react';
import { Download, Eye, FileCheck } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import type { SignedUploadFileMeta } from '../request-flow/flowTypes';
import { downloadSignedFile, fetchSignedFile } from './signedFormFiles';

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

interface UploadedFilePreviewProps {
    ticketId: string;
    uploadId: string;
    file: SignedUploadFileMeta;
    /** Opens the file in the in-app viewer. */
    onView: () => void;
}

export const UploadedFilePreview: React.FC<UploadedFilePreviewProps> = ({ ticketId, uploadId, file, onView }) => {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    const isImage = file.mimeType.startsWith('image/');

    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;
        if (!isImage) return;
        fetchSignedFile(ticketId, uploadId, file.id)
            .then((res) => {
                if (!active) return;
                objectUrl = URL.createObjectURL(res.data as Blob);
                setBlobUrl(objectUrl);
            })
            .catch(() => undefined);
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [ticketId, uploadId, file.id, isImage]);

    /** Saves the file under its own name: no new tab and no dependency on a browser PDF plugin. */
    const download = async () => {
        try {
            await downloadSignedFile(ticketId, uploadId, file);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengunduh form ber-TTD'));
        }
    };

    return (
        <div className="up-preview">
            <div className="up-preview__bar">
                <span>
                    <FileCheck size={14} aria-hidden="true" />
                    <b>{file.fileName}</b> · {fmtSize(file.sizeBytes)}
                </span>
                <div>
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-label={`Lihat ${file.fileName}`} title="Lihat" onClick={onView}>
                        <Eye aria-hidden="true" /> Lihat
                    </button>
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-label={`Unduh ${file.fileName}`} title="Unduh" onClick={() => void download()}>
                        <Download aria-hidden="true" />
                    </button>
                </div>
            </div>
            {isImage && blobUrl && (
                <button type="button" className="up-preview__body" onClick={onView} aria-label={`Lihat ${file.fileName} lebih besar`}>
                    <img src={blobUrl} alt={file.fileName} className="up-preview__img" />
                </button>
            )}
        </div>
    );
};

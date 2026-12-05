import React, { useEffect, useState } from 'react';
import { Download, Eye, FileCheck } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import type { SignedUploadFileMeta } from '../request-flow/flowTypes';

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export const UploadedFilePreview: React.FC<{ ticketId: string; uploadId: string; file: SignedUploadFileMeta }> = ({ ticketId, uploadId, file }) => {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    const isImage = file.mimeType.startsWith('image/');

    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;
        if (!isImage) return;
        api.get(`/request-flow/${ticketId}/signed-form/${uploadId}/files/${file.id}`, { responseType: 'blob' })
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

    const openOrDownload = async (download: boolean) => {
        try {
            const res = await api.get(`/request-flow/${ticketId}/signed-form/${uploadId}/files/${file.id}`, { responseType: 'blob' });
            const url = URL.createObjectURL(res.data as Blob);
            if (download) {
                const a = document.createElement('a');
                a.href = url;
                a.download = file.fileName;
                document.body.appendChild(a);
                a.click();
                a.remove();
            } else {
                window.open(url, '_blank', 'noopener');
            }
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal membuka file form ber-TTD'));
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
                    <button type="button" className="req-btn req-btn--ghost" aria-label={`Unduh ${file.fileName}`} onClick={() => void openOrDownload(true)}>
                        <Download size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="req-btn req-btn--ghost" aria-label={`Lihat ${file.fileName}`} onClick={() => void openOrDownload(false)}>
                        <Eye size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>
            {isImage && blobUrl && (
                <div className="up-preview__body">
                    <img src={blobUrl} alt={file.fileName} className="up-preview__img" />
                </div>
            )}
        </div>
    );
};

import api from '@/lib/api';
import { saveResponse } from '@/lib/pdf/downloadFile';
import type { SignedUploadFileMeta } from '../request-flow/flowTypes';

/** One stored file of a signed-form version, fetched as bytes (the endpoint needs the auth header, so no plain link). */
export const fetchSignedFile = (ticketId: string, uploadId: string, fileId: string) =>
    api.get(`/request-flow/${ticketId}/signed-form/${uploadId}/files/${fileId}`, { responseType: 'blob' });

/** Saves a signed-form file under the server's name (else its own): a real download, no new tab. */
export async function downloadSignedFile(ticketId: string, uploadId: string, file: SignedUploadFileMeta): Promise<void> {
    const res = await fetchSignedFile(ticketId, uploadId, file.id);
    saveResponse(res, file.fileName, file.mimeType || 'application/octet-stream');
}

export const isPdfFile = (file: Pick<SignedUploadFileMeta, 'mimeType' | 'fileName'>) =>
    file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.fileName);

export const isImageFile = (file: Pick<SignedUploadFileMeta, 'mimeType'>) => file.mimeType.startsWith('image/');

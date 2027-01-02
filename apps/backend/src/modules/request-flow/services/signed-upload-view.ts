import type { EFormSignedUpload, SignedUploadFileMeta, SignedUploadStatus } from '../../eform-request/entities/eform-signed-upload.entity';

export interface SignedUploadFileView extends Pick<SignedUploadFileMeta, 'id' | 'fileName' | 'mimeType' | 'sizeBytes' | 'numberUpdate' | 'chat'> {
    original?: { id: string; sizeBytes: number };
}

export interface SignedUploadView {
    id: string;
    version: number;
    status: SignedUploadStatus;
    revisionReason: string | null;
    uploadedById: string;
    uploadedByName: string;
    reviewedByName: string | null;
    reviewedAt: string | null;
    createdAt: string;
    files: SignedUploadFileView[];
}

/** One version of the signed form as the ticket page reads it; names on disk are never sent. */
export function signedUploadView(
    u: EFormSignedUpload,
    people: ReadonlyMap<string, string>,
    requesterName: string,
    requesterId?: string,
): SignedUploadView {
    return {
        id: u.id,
        version: u.version,
        status: u.status,
        revisionReason: u.revisionReason ?? null,
        uploadedById: u.uploadedById,
        uploadedByName: people.get(u.uploadedById) ?? (requesterId === undefined || u.uploadedById === requesterId ? requesterName : ''),
        reviewedByName: u.reviewedById ? (people.get(u.reviewedById) ?? null) : null,
        reviewedAt: u.reviewedAt ? new Date(u.reviewedAt).toISOString() : null,
        createdAt: new Date(u.createdAt).toISOString(),
        files: (u.files ?? []).map((f) => ({
            id: f.id, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes,
            ...(f.numberUpdate ? { numberUpdate: f.numberUpdate } : {}),
            ...(f.original ? { original: { id: f.original.id, sizeBytes: f.original.sizeBytes } } : {}),
            ...(f.chat ? { chat: f.chat } : {}),
        })),
    };
}

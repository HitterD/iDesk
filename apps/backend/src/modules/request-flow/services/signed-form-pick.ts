import { ConflictException, NotFoundException } from '@nestjs/common';
import { Like, MoreThan, type EntityManager } from 'typeorm';
import type { EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload, type SignedUploadStatus } from '../../eform-request/entities/eform-signed-upload.entity';
import { EDIT_LABEL, NUMBER_LABEL } from '../domain/grant-revision';
import { signedEndOf, uploadEndOf } from '../domain/signed-period';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import type { FlowContext } from './request-flow-reader';

export type SignedFormPick = { uploadId: string } | { scanVersion: number };

export const FORM_REFUSED = {
    notFound: 'Berkas form ber-TTD tidak ditemukan',
    stale: 'Form ber-TTD ini tidak berlaku lagi karena isian permintaan berubah. Pemohon perlu mengirim form yang baru.',
    discarded: 'Form ber-TTD ini sudah dibuang. Pilih form lain.',
    revision: 'ICT sudah meminta revisi untuk form ber-TTD ini. Pilih form yang lebih baru.',
} as const;

/** From one of these on, that version and every older one no longer count: the answers changed, or ICT refused the paper. */
const ENDS_USE: readonly SignedUploadStatus[] = ['STALE', 'REVISION_REQUESTED'];

/** The uploaded signed forms ICT may still use, newest first. */
export async function usableUploads(manager: EntityManager, eformRequestId: string): Promise<EFormSignedUpload[]> {
    const uploads = await manager.find(EFormSignedUpload, { where: { eformRequestId }, order: { version: 'DESC' } });
    const end = uploads.findIndex((u) => ENDS_USE.includes(u.status));
    return (end < 0 ? uploads : uploads.slice(0, end)).filter((u) => u.status !== 'DISCARDED');
}

/** The upload, or a refusal that says why it cannot be used for a final document. */
export async function requireUsableUpload(manager: EntityManager, eformRequestId: string, uploadId: string): Promise<EFormSignedUpload> {
    const upload = await manager.findOne(EFormSignedUpload, { where: { id: uploadId, eformRequestId } });
    if (!upload) throw new NotFoundException(FORM_REFUSED.notFound);
    if (upload.status === 'DISCARDED') {
        // Picked in "Perbaiki dokumen" and named here: about to be used. Any other discarded file stays out.
        if (!upload.files?.some((f) => f.forRepair)) throw new ConflictException(FORM_REFUSED.discarded);
        const later = await manager.find(EFormSignedUpload, { where: { eformRequestId }, order: { version: 'DESC' } });
        if (later.some((u) => u.version > upload.version && ENDS_USE.includes(u.status))) throw new ConflictException(FORM_REFUSED.stale);
        return upload;
    }
    if (upload.status === 'REVISION_REQUESTED') throw new ConflictException(FORM_REFUSED.revision);
    if (!(await usableUploads(manager, eformRequestId)).some((u) => u.id === uploadId)) throw new ConflictException(FORM_REFUSED.stale);
    return upload;
}

/**
 * A chat file that was the signed form before and no longer counts (the answers changed, or ICT refused it) cannot come
 * back as a new version: that would give the old paper the new end date.
 */
export async function assertChatFileCounts(manager: EntityManager, eformRequestId: string, path: string): Promise<void> {
    const uploads = await manager.find(EFormSignedUpload, { where: { eformRequestId }, order: { version: 'DESC' } });
    // A file ICT took back only by mistake may be picked again.
    const taken = uploads.filter((u) => u.status !== 'DISCARDED' && u.files.some((f) => f.chat?.path === path));
    if (taken.length === 0) return;
    const usable = await usableUploads(manager, eformRequestId);
    if (taken.some((u) => usable.some((other) => other.id === u.id))) return;
    throw new ConflictException(taken[0].status === 'REVISION_REQUESTED' ? FORM_REFUSED.revision : FORM_REFUSED.stale);
}

/**
 * The answers were edited after this chat message was sent. Compared in the database: the two columns keep time in
 * different ways (without and with a zone), so comparing them here could be hours off.
 */
export async function sentBeforeLastEdit(manager: EntityManager, flowId: string, messageId: string): Promise<boolean> {
    const rows: unknown[] = await manager.query(
        `SELECT 1 FROM request_document_revisions r JOIN ticket_messages m ON m.id = $2
         WHERE r."flowId" = $1 AND r.label LIKE $3 AND r."createdAt" >= m."createdAt" LIMIT 1`,
        [flowId, messageId, `${EDIT_LABEL}%`],
    );
    return rows.length > 0;
}

/** The answers were edited after this document version: a paper imported into it no longer matches them. */
export const editedAfter = (manager: EntityManager, flowId: string, version: number): Promise<boolean> =>
    manager.exists(RequestDocumentRevision, { where: { flowId, version: MoreThan(version), label: Like(`${EDIT_LABEL}%`) } });

/** The signed form ICT named, else the newest one on the ticket; null when the request was only signed in the app. */
export async function paperOf(manager: EntityManager, ctx: FlowContext, named: { uploadId?: string; scanVersion?: number }): Promise<SignedFormPick | null> {
    if (named.uploadId) return { uploadId: named.uploadId };
    if (named.scanVersion !== undefined) return { scanVersion: named.scanVersion };
    if (!ctx.eform || ctx.eform.formType === EFormType.SYNOLOGY_NAS) return null;
    const [upload] = await usableUploads(manager, ctx.eform.id);
    const imports = await manager.find(RequestDocumentRevision, { where: { flowId: ctx.flow.id, kind: 'IMP' }, order: { version: 'DESC' }, select: ['id', 'version', 'scanPath', 'createdAt'] });
    const scan = imports.find((revision) => revision.scanPath);
    // Uploaded or imported with a signature: one list, and the newest one counts.
    const newerThanUpload = scan && !(upload && new Date(upload.createdAt) >= new Date(scan.createdAt));
    if (scan && newerThanUpload && !(await editedAfter(manager, ctx.flow.id, scan.version))) return { scanVersion: scan.version };
    return upload ? { uploadId: upload.id } : null;
}

/** The end date the chosen paper was signed for ('' = none on it), or null when only the paper itself can tell. Refuses a form that no longer counts. */
export async function paperEndOf(manager: EntityManager, eform: EFormRequest, pick: SignedFormPick): Promise<string | null> {
    // Scans are only imported before the first grant, so the request's own signed date is theirs.
    if (!('uploadId' in pick)) return signedEndOf(eform);
    return uploadEndOf(eform, await requireUsableUpload(manager, eform.id, pick.uploadId));
}

/** The first document version that carries the current number; null when it never changed. */
export async function numberChangedIn(manager: EntityManager, flowId: string): Promise<number | null> {
    const change = await manager.findOne(RequestDocumentRevision, { where: { flowId, label: Like(`${NUMBER_LABEL}%`) }, order: { version: 'DESC' }, select: ['id', 'version'] });
    return change?.version ?? null;
}

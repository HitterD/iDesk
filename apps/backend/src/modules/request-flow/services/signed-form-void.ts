import { Not, type EntityManager } from 'typeorm';
import { EFormStatus, type EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';

/**
 * An answer printed on the wet-signed form changed after it was uploaded: that version no longer counts (it stays as
 * history, with what changed) and the requester has to upload a new one. Returns the voided version, or null when no
 * uploaded form was in use. Runs in the edit's transaction; the caller moves the e-form back to the upload step.
 */
export async function voidSignedFormWith(
    manager: EntityManager, eform: Pick<EFormRequest, 'id' | 'status' | 'approvalMode'>, actorId: string, changedParts: readonly string[],
): Promise<number | null> {
    // An older request that is signed in the app may hold a paper form IT saved; there the approval itself starts again.
    const inApp = eform.approvalMode !== 'PAPER_UPLOAD';
    if (!inApp && eform.status !== EFormStatus.PENDING_ICT) return null;
    const latest = await manager.findOne(EFormSignedUpload, { where: { eformRequestId: eform.id, status: Not('DISCARDED') }, order: { version: 'DESC' } });
    if (!latest || (inApp && latest.status === 'STALE')) return null;
    const names = changedParts.map((part, i) => (i === 0 ? part : part.toLowerCase()));
    const parts = names.length > 1 ? `${names.slice(0, -1).join(', ')} dan ${names[names.length - 1]}` : names[0];
    await manager.update(EFormSignedUpload, { id: latest.id }, {
        status: 'STALE', revisionReason: `${parts} diubah`, reviewedById: actorId, reviewedAt: new Date(),
    });
    return inApp ? null : latest.version;
}

/** The chat line of that edit; empty when no signed form was voided. */
export const signedFormVoidNote = (version: number | null, optional = false): string =>
    version === null ? '' : `Form ber-TTD v${version} tidak berlaku lagi.${optional ? '' : ' Pemohon perlu mencetak dan mengupload form yang baru.'}`;

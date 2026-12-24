import type { EntityManager } from 'typeorm';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import type { EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { ACCESS_KEPT_KEY, GIVEN_END_KEY } from '../domain/access-issue';
import { isGrantRevision } from '../domain/grant-revision';
import { currentEndOf, givenEndOf } from '../domain/signed-period';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';

/**
 * What a request that ends keeps in `formData` when its access was given earlier: that access still works, so the
 * reminders and access lists go on watching it until its own end ('' = permanent). Null when nothing was ever given.
 * The credentials know the end best; the answers may ask for another period by now.
 */
export async function keptAccessMarks(manager: EntityManager, flowId: string, eform: EFormRequest): Promise<Record<string, unknown> | null> {
    const revisions = await manager.find(RequestDocumentRevision, { where: { flowId }, select: ['id', 'label'] });
    if (!revisions.some((revision) => isGrantRevision(revision.label))) return null;
    const row = await manager.findOne(EFormCredential, { where: { eformRequestId: eform.id } });
    const end = row?.accessExpiresAt ? localDateKey(new Date(row.accessExpiresAt), DEFAULT_TIMEZONE) : givenEndOf(eform) ?? currentEndOf(eform);
    return { [ACCESS_KEPT_KEY]: true, [GIVEN_END_KEY]: end };
}

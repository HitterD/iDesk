import type { EntityManager } from 'typeorm';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { isGrantRevision } from '../domain/grant-revision';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import type { FlowContext } from './request-flow-reader';

/** The WIB day the access was given: a corrected document still says when that was, not when it was corrected. */
export async function grantedDayOf(manager: EntityManager, ctx: FlowContext): Promise<string> {
    const revisions = await manager.find(RequestDocumentRevision, {
        where: { flowId: ctx.flow.id }, order: { version: 'DESC' }, select: ['id', 'version', 'label', 'createdAt'],
    });
    const grant = revisions.find((revision) => isGrantRevision(revision.label));
    // Requests moved over from the old pages have no grant version of their own.
    const row = grant ? null : await manager.findOne(EFormCredential, { where: { eformRequestId: ctx.eform!.id } });
    return localDateKey(new Date(grant?.createdAt ?? row?.accessCreatedAt ?? ctx.eform!.resolvedAt ?? new Date()), DEFAULT_TIMEZONE);
}

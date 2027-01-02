import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import type { User } from '../../users/entities/user.entity';
import { canAccessDraft } from '../domain/eform-delegation';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { keptAccessMarks } from './kept-access';

export const cancelledLabel = (name: string): string => `Dibatalkan oleh ${name} · terkunci`;

/** Ends the e-form of a flow as cancelled. An access given earlier is not taken away by this: it stays watched until it ends. */
export async function cancelEformWith(manager: EntityManager, flowId: string, eform: EFormRequest): Promise<void> {
    const kept = await keptAccessMarks(manager, flowId, eform);
    await manager.update(EFormRequest, { id: eform.id }, {
        status: EFormStatus.CANCELLED, currentApproverId: null, resolvedAt: new Date(),
        ...(kept ? { formData: { ...(eform.formData ?? {}), ...kept } as never } : {}),
    });
    await manager.update(EFormApproval, { eformRequestId: eform.id, action: 'PENDING' }, { action: 'REJECTED', actionAt: new Date(), notes: 'Dibatalkan' });
}

/**
 * When a ticket that carries a draft is cancelled from the ticket side, its e-form is cancelled in the same
 * transaction; the caller then cancels the ticket. Flow and e-form are locked first (the order every flow step uses),
 * so a submit at the same moment either wins (and the guard refuses the cancel) or finds the draft gone. `guard` runs
 * under that lock and before anything is written: what it refuses leaves the draft as it was.
 * Returns the requester, or null when the ticket carries no draft; throws 403 for anyone the draft is not open to.
 */
export async function cancelDraftWith(
    manager: EntityManager, ticketId: string, actor: Pick<User, 'id' | 'role' | 'fullName'> & { siteId?: string | null },
    guard: () => Promise<void>,
): Promise<{ requesterId: string; eformRequestId: string } | null> {
    const flow = await manager.findOne(RequestFlow, { where: { ticketId }, lock: { mode: 'pessimistic_write' } });
    const eform = flow?.eformRequestId ? await manager.findOne(EFormRequest, { where: { id: flow.eformRequestId }, lock: { mode: 'pessimistic_write' } }) : null;
    if (!flow || eform?.status !== EFormStatus.DRAFT) {
        await guard();
        return null;
    }
    const ticket = await manager.findOne(Ticket, { where: { id: ticketId }, select: ['id', 'createdById', 'siteId'] });
    const viewer = { userId: actor.id, role: actor.role, siteId: actor.siteId ?? null };
    if (!canAccessDraft(viewer, { requesterId: eform.requesterId, createdById: ticket?.createdById, siteId: ticket?.siteId })) {
        throw new ForbiddenException('Hanya pemohon, pembuat draf, atau ICT di lokasi tiket yang dapat membatalkan draf ini');
    }
    await guard();
    await cancelEformWith(manager, flow.id, eform);
    const version = flow.documentVersion + 1;
    // No stored PDF: nothing was ever submitted or signed, and the current version can still be rendered.
    await manager.save(RequestDocumentRevision, manager.create(RequestDocumentRevision, {
        flowId: flow.id, version, kind: 'FIN', label: cancelledLabel(actor.fullName), actorId: actor.id,
    }));
    await manager.update(RequestFlow, { id: flow.id }, { documentVersion: version });
    return { requesterId: eform.requesterId, eformRequestId: eform.id };
}

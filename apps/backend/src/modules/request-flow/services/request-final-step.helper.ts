import type { EntityManager } from 'typeorm';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import type { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { finalRevisionLabel } from './request-confirm-flow.service';
import type { RequestDocumentService } from './request-document.service';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';

/** Written to the request's history (hardware activity comment, ticket chat) when IT finishes from "Resolved". */
export const CONFIRMATION_SKIPPED_NOTE = 'Konfirmasi pemohon dilewati — diselesaikan IT dari Resolved';

/** Chat line of a final step that also finishes the request. */
export const completedStepText = (done: string): string => `${done} — permintaan selesai. ${CONFIRMATION_SKIPPED_NOTE}.`;

export interface FinishDeps {
    hardware: Pick<HardwareRequestCommandService, 'confirmInstallationWith'>;
    documents: Pick<RequestDocumentService, 'bump'>;
}

/**
 * The agent picked "Resolved" on a request ticket: the final step (install-done / fulfill) just ran in this
 * transaction and the request now waits for the requester. That wait is skipped: the request is completed on the
 * requester's behalf, the skip is recorded, and the document gets its final, locked revision. The caller moves the
 * ticket to RESOLVED in the same commit and runs the returned `announce` after it.
 */
export async function finishWithoutConfirmation(
    manager: EntityManager, deps: FinishDeps, ctx: FlowContext, actor: FlowActor,
): Promise<() => void> {
    let announce: () => void = () => undefined;
    if (ctx.hardware) {
        const done = await deps.hardware.confirmInstallationWith(
            manager, ctx.hardware.id, actor.userId, { kind: 'ACCEPT_AS_IS', comments: CONFIRMATION_SKIPPED_NOTE }, true,
        );
        announce = done.announce;
    } else {
        await manager.update(EFormRequest, { id: ctx.eform!.id }, { status: EFormStatus.CONFIRMED, resolvedAt: new Date() });
    }
    await deps.documents.bump(ctx.flow.id, 'FIN', finalRevisionLabel(ctx.number), actor.userId, manager);
    return announce;
}

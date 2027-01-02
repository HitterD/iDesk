import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { eformCode } from '../../eform-request/ticket-link/eform-ticket.util';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { ActivityAction } from '../../hardware-request/domain/enums/activity-action.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { TicketLinkedRequestService, type LinkedPhase } from '../../ticketing/services/ticket-linked-request.service';
import { EFormTicketPhase, HardwareTicketPhase, TicketSignatureSource, TicketSystemEvent } from '../../ticketing/utils/ticket-activity.util';
import { activeStep, type ApprovalStep, type SignatureHow } from '../domain/approval-phase';
import { labelsOfFlow } from '../domain/approver-labels';
import { stepSignatureMetadata } from '../domain/hardware-signatures';
import { RequestFlow } from '../entities/request-flow.entity';
import { approveAgainWith, isReapproval } from './hardware-reapproval';
import { RequestDocumentService } from './request-document.service';
import type { FlowContext, SignedSteps } from './request-flow-reader';

/** Approval rows the e-form already uses: the manager is step 2, the GM step 3. */
const STEP_SEQUENCE: Record<ApprovalStep, number> = { MANAGER: 2, GM: 3 };
const EFORM_STATUS_OF_STEP: Record<ApprovalStep, EFormStatus> = { MANAGER: EFormStatus.PENDING_MANAGER, GM: EFormStatus.PENDING_GM };
const PENDING = 'PENDING';
const PAPER_NOTE = 'Tanda tangan kertas';

export interface SignInput {
    signer: { id: string; name: string };
    /** Who did it in iDesk: the signer, or IT importing a paper signature. */
    actorId: string;
    how: SignatureHow;
    /** PNG data URL, for a digital signature. */
    signature?: string;
    /** Stored scan (relative to `uploads/`), for a paper signature. */
    scanPath?: string;
}

export interface SignResult { step: ApprovalStep; next: ApprovalStep | null; version: number }

export interface TellInput {
    actorId: string | null;
    text: string;
    phase: 'SUBMITTED' | 'REVIEWED' | 'UPLOADED' | 'REVISION_REQUESTED' | 'SIGNED' | 'RETURNED' | 'REMINDED' | 'WITHDRAWN' | 'REJECTED' | 'INSTALLED' | 'FULFILLED' | 'CONFIRMED' | 'COMPLETED' | 'ISSUE_REPORTED' | 'CLOSED_WITHOUT_ACCESS' | 'DOCUMENT_REPAIRED';
    target?: TicketStatus;
    /** Only with target IN_PROGRESS: take a RESOLVED ticket back (the requester reported an issue). */
    reopenResolved?: boolean;
    reason?: string | null;
    resolutionNote?: string | null;
    signatureSource?: TicketSignatureSource;
    savedForNext?: boolean;
    handoverDetails?: {
        directHandover?: boolean;
        withoutRequester?: boolean;
        notes?: string;
        photoUrl?: string;
        recipientName?: string | null;
        items?: { name: string; quantity: number; codes: string[]; noAssetCode?: boolean }[];
    };
    eformDetails?: {
        withoutRequester?: boolean;
        notes?: string;
    };
}

/**
 * Moves a request along its approval route: where it waits next, what a signature changes, and what the ticket's chat
 * says. Used by IT's review, the approver's decision and the paper-signature import alike.
 */
@Injectable()
export class RequestFlowStepper {
    constructor(
        private readonly hardware: HardwareRequestCommandService,
        private readonly documents: RequestDocumentService,
        private readonly linked: TicketLinkedRequestService,
        @Optional() @InjectRepository(User) private readonly users?: Repository<User>,
    ) {}

    /**
     * Decides where the request waits after the route (or a signature) changed: for the next unsigned step of the
     * route, or, when none is left, as approved. Returns the active step waited on, or null when approved OR
     * redirected back to IT review (`ctx.flow.returnedReason` is set in the latter case).
     */
    async advance(manager: EntityManager, ctx: FlowContext, signed: SignedSteps, actorId: string): Promise<ApprovalStep | null> {
        const route = ctx.flow.route!;
        const next = activeStep(route, signed);
        if (next) return (await this.waitFor(manager, ctx, next)) ? next : null;
        await this.approveAll(manager, ctx, actorId);
        return null;
    }

    /** Records the signature of the active step, adds its revision and advances. */
    async sign(manager: EntityManager, ctx: FlowContext, input: SignInput): Promise<SignResult> {
        const step = ctx.step!;
        await this.saveSignature(manager, ctx, step, input);
        const label = input.how === 'paper'
            ? `Impor scan TTD basah — ${labelsOfFlow(ctx).step[step]} (${input.signer.name})`
            : `TTD ${labelsOfFlow(ctx).step[step]} (digital) — ${input.signer.name}`;
        const version = await this.documents.bump(ctx.flow.id, input.how === 'paper' ? 'IMP' : 'DIG', label, input.actorId, manager);
        if (input.scanPath) await this.documents.attachScan(ctx.flow.id, version, input.scanPath, manager);
        const signed = { ...ctx.signed, [step === 'MANAGER' ? 'manager' : 'gm']: true };
        const next = await this.advance(manager, ctx, signed, input.actorId);
        return { step, next, version };
    }

    /**
     * Where the ticket goes once a step is done: a request ticket stays IN_PROGRESS for the whole flow (no SLA runs on
     * it, see `isNonSlaTicket`); the phase chip tells who it waits on. WAITING_VENDOR is no longer used, so a vendor
     * appointment is never faked and a step that finds the ticket already IN_PROGRESS is a no-op.
     */
    holdTarget(_ctx: FlowContext, _next: ApprovalStep | null): TicketStatus {
        return TicketStatus.IN_PROGRESS;
    }

    /** The structured twin of a system message: who did it and which request card it belongs to. */
    eventOf(ctx: FlowContext, actor: { userId: string; fullName: string } | null, phase: TellInput['phase'], reason?: string | null): TicketSystemEvent {
        const base = { v: 1 as const, actor: actor ? { id: actor.userId, name: actor.fullName } : null, changes: [], ...(reason ? { reason } : {}) };
        return ctx.hardware
            ? { ...base, hardwareRequest: { id: ctx.hardware.id, number: ctx.hardware.requestNumber, phase: phase as HardwareTicketPhase } }
            : { ...base, eformRequest: { id: ctx.eform!.id, code: eformCode(ctx.eform!.id), formType: ctx.eform!.formType, phase: phase as EFormTicketPhase } };
    }

    /** One system message on the ticket, with the structured event the chat renders as a card. */
    async tell(ctx: FlowContext, input: TellInput): Promise<void> {
        await this.linked.record(this.linkedPhase(ctx, input));
    }

    tellWithin(manager: EntityManager, ctx: FlowContext, input: TellInput): Promise<() => Promise<void>> {
        return this.linked.recordWithin(manager, this.linkedPhase(ctx, input));
    }

    private linkedPhase(ctx: FlowContext, input: TellInput): LinkedPhase {
        const eventBase = {
            ...(input.reason ? { reason: input.reason } : {}),
            ...(input.signatureSource ? { signatureSource: input.signatureSource } : {}),
            ...(input.savedForNext ? { savedForNext: true } : {}),
        };
        return {
            ticketId: ctx.ticket.id,
            actorId: input.actorId,
            target: input.target,
            ...(input.reopenResolved ? { reopenResolved: true as const } : {}),
            ...(input.resolutionNote ? { resolutionNote: input.resolutionNote } : {}),
            text: input.text,
            event: ctx.hardware
                ? {
                    ...eventBase,
                    hardwareRequest: {
                        id: ctx.hardware.id,
                        number: ctx.hardware.requestNumber,
                        phase: input.phase as HardwareTicketPhase,
                        ...(input.handoverDetails ?? {}),
                    },
                }
                : {
                    ...eventBase,
                    eformRequest: {
                        id: ctx.eform!.id,
                        code: eformCode(ctx.eform!.id),
                        formType: ctx.eform!.formType,
                        phase: input.phase as EFormTicketPhase,
                        ...(input.eformDetails ?? {}),
                    },
                },
        };
    }

    private async saveSignature(manager: EntityManager, ctx: FlowContext, step: ApprovalStep, input: SignInput): Promise<void> {
        const { signer, how, signature } = input;
        if (ctx.hardware) {
            await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
                requestId: ctx.hardware.id,
                actorId: signer.id,
                action: ActivityAction.UPDATED,
                fromStatus: RequestStatus.UNDER_REVIEW,
                toStatus: RequestStatus.UNDER_REVIEW,
                metadata: stepSignatureMetadata(step, signer.id, signer.name, how, signature),
            }));
            return;
        }
        const eformId = ctx.eform!.id;
        await manager.save(EFormSignature, manager.create(EFormSignature, {
            eformRequestId: eformId,
            signerId: signer.id,
            signerName: signer.name,
            signatureData: how === 'paper' ? null : (signature ?? null),
            how,
            signerRole: step,
        }));
        await manager.update(EFormApproval, { eformRequestId: eformId, role: step, action: PENDING }, {
            action: 'APPROVED', actionAt: new Date(), ...(how === 'paper' ? { notes: PAPER_NOTE } : {}),
        });
        if (step === 'GM') await manager.update(EFormRequest, { id: eformId }, { gmApprovedAt: new Date() });
    }

    /** Hands the request to the active step's approver; returns false when redirected to review for missing/inactive approver. */
    private async waitFor(manager: EntityManager, ctx: FlowContext, step: ApprovalStep): Promise<boolean> {
        const { flow } = ctx;
        const approverId = step === 'MANAGER' ? flow.managerId : (flow.gmId ?? ctx.eform?.gmApproverId ?? null);
        const approverRow = approverId && typeof manager.findOne === 'function'
            ? await manager.findOne(User, { where: { id: approverId }, select: ['id', 'isActive'] })
            : undefined;
        const inactive = Boolean(approverId) && (approverRow ? approverRow.isActive === false : this.users != null);
        if (!approverId || inactive) {
            const reason = step === 'GM' ? 'Pilih GM penyetuju' : 'Pilih atasan penyetuju';
            flow.returnedReason = reason;
            if (step === 'GM') flow.gmId = null;
            else flow.managerId = null;
            await manager.update(RequestFlow, { id: flow.id }, {
                returnedReason: reason,
                ...(step === 'GM' ? { gmId: null } : { managerId: null }),
            });
            if (ctx.eform) {
                ctx.eform.currentApproverId = null;
                if (step === 'GM') ctx.eform.gmApproverId = null;
                await manager.update(EFormRequest, { id: ctx.eform.id }, {
                    status: EFormStatus.PENDING_REVIEW,
                    currentApproverId: null,
                    ...(step === 'GM' ? { gmApproverId: null } : {}),
                });
                await manager.delete(EFormApproval, { eformRequestId: ctx.eform.id, action: PENDING });
            }
            return false;
        }
        if (!ctx.eform) return true;
        const gmApproverId = flow.gmId ?? ctx.eform.gmApproverId ?? null;
        await manager.update(EFormRequest, { id: ctx.eform.id }, {
            status: EFORM_STATUS_OF_STEP[step],
            currentApproverId: approverId,
            requiresGm: flow.route === 'MANAGER_GM',
            gmApproverId: flow.route === 'MANAGER_GM' ? gmApproverId : null,
        });
        await manager.delete(EFormApproval, { eformRequestId: ctx.eform.id, action: PENDING });
        await manager.save(EFormApproval, manager.create(EFormApproval, {
            eformRequestId: ctx.eform.id, approverId, role: step, action: PENDING, sequence: STEP_SEQUENCE[step],
        }));
        return true;
    }

    /** Nothing is left to sign: hardware is approved (and starts procurement or installation), e-form goes to IT. */
    private async approveAll(manager: EntityManager, ctx: FlowContext, actorId: string): Promise<void> {
        if (ctx.hardware) {
            const fromStock = ctx.flow.hardwareSource === 'IT_STOCK';
            // Approved again after an edit: what was bought stays bought, only the rest is procured.
            if (isReapproval(ctx.hardware.items ?? [])) await approveAgainWith(manager, this.hardware, actorId, ctx.hardware.id, fromStock);
            else await this.hardware.approveAndStartWith(manager, actorId, ctx.hardware.id, { fromStock });
            return;
        }
        await manager.delete(EFormApproval, { eformRequestId: ctx.eform!.id, action: PENDING });
        await manager.update(EFormRequest, { id: ctx.eform!.id }, {
            status: EFormStatus.PENDING_ICT,
            currentApproverId: null,
            requiresGm: ctx.flow.route === 'MANAGER_GM',
            gmApproverId: ctx.flow.route === 'MANAGER_GM' ? ctx.flow.gmId : null,
        });
    }
}

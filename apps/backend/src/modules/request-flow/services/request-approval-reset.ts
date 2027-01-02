import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { ActivityAction } from '../../hardware-request/domain/enums/activity-action.enum';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import type { ApprovalStep } from '../domain/approval-phase';
import { STEP_SIGNATURE_ACTION } from '../domain/hardware-signatures';
import type { FlowContext } from './request-flow-reader';
import type { RequestFlowStepper } from './request-flow-stepper';

/** Marks a signature (approval row, e-form signature, hardware step) that a later edit made void; kept for the history. */
export const VOID_PREFIX = 'VOID_';
const REQUESTER_ROLE = 'REQUESTER';
const APPROVER_ROLES: readonly ApprovalStep[] = ['MANAGER', 'GM'];
const VOID_ACTION = 'VOID';
const VOID_NOTE = 'Dibatalkan: isian permintaan diubah setelah ditandatangani';
/** Hardware states past the approval; an edit with voided signatures takes the request back to UNDER_REVIEW. */
const PAST_APPROVAL: readonly string[] = [
    RequestStatus.APPROVED, RequestStatus.PROCUREMENT, RequestStatus.AWAITING_DELIVERY, RequestStatus.INSTALLATION,
];
/** Schedules that still stand; going back to approval cancels them (the installation is not agreed any more). */
const OPEN_SCHEDULES: readonly InstallStatus[] = [
    InstallStatus.PROPOSED, InstallStatus.PROPOSED_AWAITING_USER, InstallStatus.CONFIRMED, InstallStatus.IN_PROGRESS, InstallStatus.RESCHEDULE_REQUESTED,
];

export interface ApprovalReset {
    /** Steps whose signature became void (empty: nothing was signed, nothing changes). */
    voided: ApprovalStep[];
    /** The step the request waits on again (null: back in IT's review, or no route). */
    next: ApprovalStep | null;
}

export function signedSteps(ctx: FlowContext): ApprovalStep[] {
    return APPROVER_ROLES.filter((step) => (step === 'MANAGER' ? ctx.signed.manager : ctx.signed.gm));
}

/**
 * Owner decision (item 22-C): an edit after an approver signed makes every approver signature void and the approval
 * starts again at the first step of the route. Bought or arrived goods keep their purchase record (vendor, cost,
 * invoice); after the new approval only the goods not bought yet go through procurement. Runs in the edit's
 * transaction; the caller bumps the document revision and tells the chat.
 */
export async function resetApprovalsWith(
    manager: EntityManager, ctx: FlowContext, actorId: string, stepper: Pick<RequestFlowStepper, 'advance'>, waitsForRequester = false,
): Promise<ApprovalReset> {
    const voided = signedSteps(ctx);
    if (voided.length === 0) return { voided, next: null };
    if (ctx.hardware) await voidHardware(manager, ctx, actorId, voided);
    else await voidEform(manager, ctx);
    const unsigned = { manager: false, gm: false };
    ctx.signed = unsigned;
    // A request IT has to look at again (returned) stays in review; otherwise it waits on the first approver again.
    // One its requester has to sign again goes to them first, and through IT's review after that.
    if (waitsForRequester || !ctx.flow.route || ctx.flow.route === 'NONE' || ctx.flow.returnedReason) return { voided, next: null };
    const next = await stepper.advance(manager, ctx, unsigned, actorId);
    return { voided, next };
}

/**
 * The requester signed other answers than the ones stored now: their signature is void (kept for the history) and the
 * request is a draft again, which only they can check, sign and submit (`NasDraftService.submit`).
 */
export async function returnToRequesterWith(manager: EntityManager, ctx: FlowContext, editorId: string): Promise<void> {
    const eform = ctx.eform!;
    await manager.update(EFormSignature, { eformRequestId: eform.id, signerRole: REQUESTER_ROLE }, { signerRole: `${VOID_PREFIX}${REQUESTER_ROLE}` });
    await manager.delete(EFormApproval, { eformRequestId: eform.id, action: 'PENDING' });
    await manager.update(EFormRequest, { id: eform.id }, {
        status: EFormStatus.DRAFT, termsAccepted: false, currentApproverId: null, proposedById: eform.proposedById ?? editorId,
    });
    // Nobody else is waited on any more.
    Object.assign(ctx, { step: null, approverId: null });
}

async function voidHardware(manager: EntityManager, ctx: FlowContext, actorId: string, voided: ApprovalStep[]): Promise<void> {
    const hardware = ctx.hardware!;
    const rows = await manager.find(HardwareRequestActivity, { where: { requestId: hardware.id, action: STEP_SIGNATURE_ACTION as ActivityAction } });
    const signatures = rows.filter((row) => voided.includes(row.metadata?.step as ApprovalStep));
    // The step key is renamed, so every reader (`metadata->>'step' = 'MANAGER'`) stops counting it; the row stays.
    await manager.save(HardwareRequestActivity, signatures.map((row) => Object.assign(row, {
        metadata: { ...row.metadata, step: `${VOID_PREFIX}${String(row.metadata.step)}`, voidedAt: new Date().toISOString() },
    })));
    const from = hardware.status as RequestStatus;
    if (PAST_APPROVAL.includes(from)) {
        // Deliberately outside the state machine: approval is repeated, nothing bought is undone.
        await manager.update(HardwareRequest, { id: hardware.id }, { status: RequestStatus.UNDER_REVIEW, approvedAt: null, approvedById: null } as never);
        await manager.update(InstallationSchedule, { requestId: hardware.id, status: In([...OPEN_SCHEDULES]) }, { status: InstallStatus.CANCELLED });
        hardware.status = RequestStatus.UNDER_REVIEW;
    }
    await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
        requestId: hardware.id, actorId, action: ActivityAction.UPDATED, fromStatus: from, toStatus: hardware.status as RequestStatus,
        metadata: { change: 'APPROVALS_VOIDED', steps: voided },
    }));
}

async function voidEform(manager: EntityManager, ctx: FlowContext): Promise<void> {
    const id = ctx.eform!.id;
    await manager.update(EFormApproval, { eformRequestId: id, role: In([...APPROVER_ROLES]), action: 'APPROVED' }, { action: VOID_ACTION, notes: VOID_NOTE });
    for (const role of APPROVER_ROLES) {
        await manager.update(EFormSignature, { eformRequestId: id, signerRole: role }, { signerRole: `${VOID_PREFIX}${role}` });
    }
    await manager.update(EFormRequest, { id }, { gmApprovedAt: null } as never);
}

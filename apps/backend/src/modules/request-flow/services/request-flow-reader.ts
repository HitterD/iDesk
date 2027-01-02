import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { activeStep, approvalPhaseOf, type ApprovalStep, type FlowPhase } from '../domain/approval-phase';
import { signedSlots, STEP_SIGNATURE_ACTION } from '../domain/hardware-signatures';
import { canAccessDraft, isUnsubmittedDraft, type DraftViewer } from '../domain/eform-delegation';
import type { RequestKind } from '../domain/request-kind';
import { RequestFlow } from '../entities/request-flow.entity';

export interface SignedSteps { manager: boolean; kadiv?: boolean; gm: boolean }

/** A request flow with everything the review and approval steps decide from. */
export interface FlowContext {
    flow: RequestFlow;
    ticket: Ticket;
    kind: RequestKind;
    requesterId: string;
    requesterName: string;
    /** Hardware request number, or the e-form's document number. */
    number: string;
    hardware: HardwareRequest | null;
    eform: EFormRequest | null;
    signed: SignedSteps;
    phase: FlowPhase;
    /** The approval step waiting for a signature under the current route, if any. */
    step: ApprovalStep | null;
    /** Who must sign that step. */
    approverId: string | null;
    /** Timestamp when the manager approved (if any). */
    managerApprovedAt?: Date | null;
    gmApprovedAt?: Date | null;
}

const MANAGER_ROLE = 'MANAGER';
const GM_ROLE = 'GM';
const APPROVED = 'APPROVED';

/** Refuses a draft its requester has not submitted to everyone but the people of `canAccessDraft`. */
export function assertDraftReadable(viewer: DraftViewer, ctx: FlowContext): void {
    if (!ctx.eform || !isUnsubmittedDraft(ctx.eform)) return;
    const draft = { requesterId: ctx.requesterId, createdById: ctx.ticket.createdById, siteId: ctx.ticket.siteId };
    if (!canAccessDraft(viewer, draft)) throw new ForbiddenException('Tidak berhak membuka permintaan ini');
}

/** Loads a request ticket's flow, its hardware or e-form request, and where the approval stands. */
@Injectable()
export class RequestFlowReader {
    constructor(private readonly dataSource: DataSource) {}

    /**
     * Reads everything `work` loads as of one moment, without blocking writers: an edit that commits in between can
     * not pair the flow (version) of before with the answers and signatures of after.
     */
    snapshot<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
        return this.dataSource.transaction('REPEATABLE READ', work);
    }

    /**
     * `lock` row-locks the flow, then its e-form, for the rest of the caller's transaction: two decisions cannot both
     * pass, and what was read stays what is stored until the commit.
     */
    async load(ticketId: string, manager: EntityManager = this.dataSource.manager, lock = false): Promise<FlowContext> {
        const flow = await manager.findOne(RequestFlow, { where: { ticketId }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
        const ticket = flow ? await manager.findOne(Ticket, { where: { id: ticketId } }) : null;
        if (!flow || !ticket) throw new NotFoundException('Permintaan tidak ditemukan');
        return flow.kind === 'HARDWARE' ? this.forHardware(manager, flow, ticket) : this.forEform(manager, flow, ticket, lock);
    }

    private async forHardware(manager: EntityManager, flow: RequestFlow, ticket: Ticket): Promise<FlowContext> {
        const hardware = flow.hardwareRequestId
            ? await manager.findOne(HardwareRequest, { where: { id: flow.hardwareRequestId }, relations: { items: true, requester: true } })
            : null;
        if (!hardware) throw new NotFoundException('Permintaan hardware tidak ditemukan');
        const activities = await manager.find(HardwareRequestActivity, { where: { requestId: hardware.id }, order: { createdAt: 'ASC' } });
        const slots = signedSlots(activities, '');
        const managerActivity = [...activities]
            .reverse()
            .find((a) => a.action === STEP_SIGNATURE_ACTION && a.metadata?.step === MANAGER_ROLE);
        return this.build(manager, flow, ticket, {
            requesterId: hardware.requesterId,
            requesterName: hardware.requester?.fullName ?? '',
            number: hardware.requestNumber,
            status: hardware.status,
            signed: { manager: Boolean(slots.MANAGER), gm: Boolean(slots.GM) },
            managerApprovedAt: managerActivity?.createdAt ?? null,
            gmApprovedAt: [...activities].reverse().find((a) => a.action === STEP_SIGNATURE_ACTION && a.metadata?.step === GM_ROLE)?.createdAt ?? null,
            hardware,
            eform: null,
        });
    }

    private async forEform(manager: EntityManager, flow: RequestFlow, ticket: Ticket, lock: boolean): Promise<FlowContext> {
        const eform = flow.eformRequestId
            ? await manager.findOne(EFormRequest, { where: { id: flow.eformRequestId }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) })
            : null;
        if (!eform) throw new NotFoundException('Pengajuan akses tidak ditemukan');
        const approvals = await manager.find(EFormApproval, { where: { eformRequestId: eform.id } });
        const signedBy = (role: string) => approvals.some((a) => a.role === role && a.action === APPROVED);
        const managerApproval = approvals.find((a) => a.role === MANAGER_ROLE && a.action === APPROVED);
        return this.build(manager, flow, ticket, {
            requesterId: eform.requesterId,
            requesterName: eform.requesterName,
            number: eform.documentNumber ?? '',
            status: eform.status,
            signed: { manager: signedBy(MANAGER_ROLE), kadiv: signedBy('KADIV'), gm: signedBy(GM_ROLE) || Boolean(eform.gmApprovedAt) },
            managerApprovedAt: managerApproval?.actionAt ?? null,
            hardware: null,
            eform,
        });
    }

    private async build(
        manager: EntityManager,
        flow: RequestFlow,
        ticket: Ticket,
        parts: Pick<FlowContext, 'requesterId' | 'requesterName' | 'number' | 'signed' | 'hardware' | 'eform' | 'managerApprovedAt' | 'gmApprovedAt'> & { status: string },
    ): Promise<FlowContext> {
        const { status, ...rest } = parts;
        const rawGmId = flow.gmId ?? rest.eform?.gmApproverId ?? rest.eform?.currentApproverId ?? null;
        const baseStep = flow.route ? activeStep(flow.route, rest.signed) : null;
        const waitingOnGm = (flow.kind === 'EFORM' && status === EFormStatus.PENDING_GM)
            || (flow.kind === 'HARDWARE' && baseStep === 'GM');
        let gmApproverId = rawGmId;
        if (waitingOnGm && rawGmId && typeof manager.findOne === 'function') {
            const gmUser = await manager.findOne(User, { where: { id: rawGmId }, select: ['id', 'isActive'] });
            if (!gmUser || gmUser.isActive === false) gmApproverId = null;
        }
        const rawPhase = approvalPhaseOf(flow.kind, status, flow.route, flow.returnedReason, Boolean(gmApproverId));
        const phase = rawPhase === 'approval' && baseStep === 'GM' && !gmApproverId ? 'review' : rawPhase;
        const step = phase === 'approval' ? baseStep : null;
        const approverId = step === 'MANAGER' ? flow.managerId : step === 'GM' ? gmApproverId : null;
        return { flow, ticket, kind: flow.kind, ...rest, phase, step, approverId };
    }
}

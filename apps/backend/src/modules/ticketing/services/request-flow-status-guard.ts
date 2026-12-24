import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TicketStatus } from '../entities/ticket.entity';
import {
    EFORM_ENDED_STATUSES,
    finalStepRequiredMessage,
    HARDWARE_ENDED_STATUSES,
    isFlowGuardedTarget,
    REQUEST_FLOW_FINAL_STEP_CODE,
    REQUEST_FLOW_MESSAGES,
    requestFlowState,
    requestFlowSummary,
} from '../utils/request-flow-state.util';

type QueryManager = Pick<EntityManager, 'query'>;

type RequestLabel = 'Hardware' | 'E-Form';

/** A proposal the requester has not submitted yet is not a running request. */
const PROPOSAL_STATUS = 'DRAFT';

/**
 * B2: an agent cannot resolve or close a request ticket by a plain status change while its request still runs; the
 * final step (install-done / fulfill with `complete`) does that and records what the request needs (assets, access,
 * IT signature). The 409 carries a code and phase so the client opens that step or names the missing step.
 */
export async function assertNoManualFlowFinish(
    manager: QueryManager, ticketId: string, from: TicketStatus, to: TicketStatus | undefined,
): Promise<void> {
    if (!to || to === from || !isFlowGuardedTarget(to)) return;
    const summary = await requestFlowSummary(manager, ticketId);
    if (summary.state === 'running') {
        throw new ConflictException({
            code: REQUEST_FLOW_FINAL_STEP_CODE,
            message: finalStepRequiredMessage(summary.phase, summary.slotsOffered),
            phase: summary.phase,
            slotsOffered: summary.slotsOffered,
        });
    }
}

/** Same rule for the bulk update, which skips such tickets instead of failing the batch. */
export async function blocksManualFlowFinish(manager: QueryManager, ticketId: string, to: TicketStatus | undefined): Promise<boolean> {
    if (!isFlowGuardedTarget(to)) return false;
    return (await requestFlowState(manager, ticketId)) === 'running';
}

/** B3: the requester cannot close a ticket over a request that still runs (they cancel the request instead). */
export async function assertNoRequesterCloseOverRunningFlow(manager: QueryManager, ticketId: string): Promise<void> {
    if ((await requestFlowState(manager, ticketId)) === 'running') {
        throw new ConflictException(REQUEST_FLOW_MESSAGES.stillRunning);
    }
}

/**
 * A request belongs to a ticket through its request flow, the ticket it was proposed from (`sourceTicketId`) or, for
 * requests filed on the old hardware pages, the installation ticket of its schedule.
 */
const RUNNING_REQUEST_SQL = `
    SELECT 'Hardware' AS kind FROM hardware_requests h
     WHERE h.status::text <> ALL($2::text[])
       AND (h."sourceTicketId" = $1
            OR h.id IN (SELECT rf."hardwareRequestId" FROM request_flows rf WHERE rf."ticketId" = $1)
            OR h.id IN (SELECT s."requestId" FROM installation_schedules s WHERE s."ticketId" = $1))
    UNION ALL
    SELECT 'E-Form' AS kind FROM eform_requests e
     WHERE e.status::text <> ALL($3::text[])
       AND (e."sourceTicketId" = $1
            OR e.id IN (SELECT rf."eformRequestId" FROM request_flows rf WHERE rf."ticketId" = $1))
    LIMIT 1`;

async function runningRequestOn(manager: QueryManager | null | undefined, ticketId: string): Promise<RequestLabel | null> {
    // Same tolerance as `requestFlowSummary`: a manager without raw queries (unit doubles) means no request.
    if (!manager || typeof manager.query !== 'function') return null;
    const rows: { kind: RequestLabel }[] = await manager.query(RUNNING_REQUEST_SQL, [
        ticketId,
        [...HARDWARE_ENDED_STATUSES, PROPOSAL_STATUS],
        [...EFORM_ENDED_STATUSES, PROPOSAL_STATUS],
    ]);
    return rows?.[0]?.kind ?? null;
}

/** Q20: a ticket cannot be cancelled while a Hardware or E-Form request on it still runs. */
export async function assertNoCancelOverRunningRequest(manager: QueryManager | null | undefined, ticketId: string): Promise<void> {
    const kind = await runningRequestOn(manager, ticketId);
    if (kind) {
        throw new ConflictException(
            `Tiket tidak bisa dibatalkan karena permintaan ${kind} pada tiket ini masih berjalan. Batalkan permintaannya dulu atau tunggu sampai selesai.`,
        );
    }
}

/** Same rule for the bulk update, which skips such tickets. */
export async function blocksCancelOverRunningRequest(manager: QueryManager, ticketId: string): Promise<boolean> {
    return (await runningRequestOn(manager, ticketId)) !== null;
}

/** Both bulk rules in one: a running request ticket is neither finished nor cancelled. */
export async function blocksBulkStatusChange(manager: QueryManager, ticketId: string, to: TicketStatus): Promise<boolean> {
    if (to === TicketStatus.CANCELLED) return blocksCancelOverRunningRequest(manager, ticketId);
    return blocksManualFlowFinish(manager, ticketId, to);
}

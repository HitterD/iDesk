import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TicketStatus } from '../entities/ticket.entity';
import {
    finalStepRequiredMessage,
    isFlowGuardedTarget,
    REQUEST_FLOW_FINAL_STEP_CODE,
    REQUEST_FLOW_MESSAGES,
    requestFlowState,
    requestFlowSummary,
} from '../utils/request-flow-state.util';

type QueryManager = Pick<EntityManager, 'query'>;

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

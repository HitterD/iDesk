import { ConflictException } from '@nestjs/common';
import { TicketStatus } from '../entities/ticket.entity';
import { REQUEST_FLOW_FINAL_STEP_CODE } from '../utils/request-flow-state.util';
import { assertNoManualFlowFinish, assertNoRequesterCloseOverRunningFlow, blocksManualFlowFinish } from './request-flow-status-guard';

const flowWith = (hw: string | null, ef: string | null = null) => ({ query: jest.fn(async () => [{ hw, ef }]) }) as never;
const noFlow = { query: jest.fn(async () => []) } as never;

describe('request-flow status guard (B2/B3)', () => {
    it('refuses an agent RESOLVED on a running request ticket with the final-step code', async () => {
        const error = await assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED).catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toMatchObject({ code: REQUEST_FLOW_FINAL_STEP_CODE });
    });

    it('lets other statuses, non-flow tickets and finished requests through', async () => {
        await expect(assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.TODO, TicketStatus.IN_PROGRESS)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(noFlow, 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(flowWith(null, 'CONFIRMED'), 't', TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED)).resolves.toBeUndefined();
        await expect(assertNoManualFlowFinish(flowWith('UNDER_REVIEW'), 't', TicketStatus.RESOLVED, TicketStatus.RESOLVED)).resolves.toBeUndefined();
    });

    it('bulk skips the same tickets instead of throwing', async () => {
        await expect(blocksManualFlowFinish(flowWith(null, 'PENDING_ICT'), 't', TicketStatus.RESOLVED)).resolves.toBe(true);
        await expect(blocksManualFlowFinish(flowWith(null, 'PENDING_ICT'), 't', TicketStatus.IN_PROGRESS)).resolves.toBe(false);
    });

    it('the requester cannot close over a running request, but can over one awaiting confirmation', async () => {
        await expect(assertNoRequesterCloseOverRunningFlow(flowWith('PROCUREMENT'), 't')).rejects.toThrow(ConflictException);
        await expect(assertNoRequesterCloseOverRunningFlow(flowWith('AWAITING_USER_CONFIRMATION'), 't')).resolves.toBeUndefined();
    });
});

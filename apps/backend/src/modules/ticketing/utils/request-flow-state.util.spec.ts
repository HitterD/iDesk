import { TicketStatus } from '../entities/ticket.entity';
import { isFlowGuardedTarget, requestFlowState } from './request-flow-state.util';

const managerReturning = (rows: unknown[]) => ({ query: jest.fn(async () => rows) }) as never;

describe('requestFlowState', () => {
    it('is none without a flow row or without raw queries', async () => {
        await expect(requestFlowState(managerReturning([]), 't')).resolves.toBe('none');
        await expect(requestFlowState({} as never, 't')).resolves.toBe('none');
    });

    it.each([
        [{ hw: 'UNDER_REVIEW', ef: null }, 'running'],
        [{ hw: 'INSTALLATION', ef: null }, 'running'],
        [{ hw: 'AWAITING_USER_CONFIRMATION', ef: null }, 'awaiting'],
        [{ hw: 'COMPLETED', ef: null }, 'ended'],
        [{ hw: 'CANCELLED', ef: null }, 'ended'],
        [{ hw: null, ef: 'PENDING_MANAGER' }, 'running'],
        [{ hw: null, ef: 'PENDING_ICT' }, 'running'],
        [{ hw: null, ef: 'AWAITING_CONFIRMATION' }, 'awaiting'],
        [{ hw: null, ef: 'CONFIRMED' }, 'ended'],
        [{ hw: null, ef: 'REJECTED' }, 'ended'],
    ])('%o → %s', async (row, state) => {
        await expect(requestFlowState(managerReturning([row]), 't')).resolves.toBe(state);
    });

    it('guards only RESOLVED and CLOSED', () => {
        expect(isFlowGuardedTarget(TicketStatus.RESOLVED)).toBe(true);
        expect(isFlowGuardedTarget(TicketStatus.CLOSED)).toBe(true);
        expect(isFlowGuardedTarget(TicketStatus.IN_PROGRESS)).toBe(false);
        expect(isFlowGuardedTarget(undefined)).toBe(false);
    });
});

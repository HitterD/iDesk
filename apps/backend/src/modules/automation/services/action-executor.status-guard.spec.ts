import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { ActionType, TriggerType } from '../types/workflow.types';
import { ActionExecutorService } from './action-executor.service';
import { ConditionEvaluatorService } from './condition-evaluator.service';
import { WorkflowEngineService } from './workflow-engine.service';

const ticket = { id: 't1', ticketNumber: 'T-1', status: TicketStatus.IN_PROGRESS, priority: 'LOW' };
const actions = [
    { type: ActionType.CHANGE_STATUS, config: { status: TicketStatus.CANCELLED }, order: 1 },
    { type: ActionType.CHANGE_PRIORITY, config: { priority: 'HIGH' }, order: 2 },
];

/** `rows` is what the guard's query returns: `{ kind }` for the cancel rule, `{ hw, ef }` for the finish rule. */
function setup(rows: object[]) {
    const ticketRepo = {
        update: jest.fn(),
        findOne: jest.fn(async () => ticket),
        manager: { query: jest.fn(async () => rows) },
    };
    const executor = new ActionExecutorService(ticketRepo as never, {} as never, {} as never, { emit: jest.fn() } as never);
    return { ticketRepo, executor };
}

describe('automation "change status" to CANCELLED over a running request (Q20)', () => {
    it.each(['Hardware', 'E-Form'] as const)('refuses it for a running %s request and still runs the next action', async (kind) => {
        const { ticketRepo, executor } = setup([{ kind }]);

        const results = await executor.executeActions(actions, ticket as never);

        expect(results[0]).toMatchObject({ type: ActionType.CHANGE_STATUS, success: false });
        expect(results[0].error).toContain(`permintaan ${kind}`);
        expect(results[1]).toMatchObject({ type: ActionType.CHANGE_PRIORITY, success: true });
        expect(ticketRepo.update.mock.calls).toEqual([['t1', { priority: 'HIGH' }]]);
    });

    it('records the refusal in the workflow execution log', async () => {
        const { ticketRepo, executor } = setup([{ kind: 'Hardware' }]);
        const rule = { id: 'r1', name: 'cancel', trigger: { type: TriggerType.TICKET_UPDATED }, conditions: [], actions };
        const ruleRepo = { find: jest.fn(async () => [rule]), update: jest.fn() };
        const executionRepo = { save: jest.fn() };
        const engine = new WorkflowEngineService(
            ruleRepo as never, executionRepo as never, ticketRepo as never, new ConditionEvaluatorService(), executor,
        );
        jest.useFakeTimers();

        await engine.trigger(TriggerType.TICKET_UPDATED, 't1');

        expect(executionRepo.save).toHaveBeenCalledWith(expect.objectContaining({
            actionsExecuted: [
                expect.objectContaining({ success: false, error: expect.stringContaining('tidak bisa dibatalkan') }),
                expect.objectContaining({ success: true }),
            ],
        }));
        jest.useRealTimers();
    });

    it('cancels when no request is running', async () => {
        const { ticketRepo, executor } = setup([]);

        const [result] = await executor.executeActions(actions, ticket as never);

        expect(result.success).toBe(true);
        expect(ticketRepo.update).toHaveBeenCalledWith('t1', { status: TicketStatus.CANCELLED });
    });
});

describe('automation "change status" to RESOLVED/CLOSED over a running request (B2)', () => {
    const change = (status: TicketStatus) => [
        { type: ActionType.CHANGE_STATUS, config: { status }, order: 1 },
        { type: ActionType.CHANGE_PRIORITY, config: { priority: 'HIGH' }, order: 2 },
    ];

    it.each([
        [TicketStatus.RESOLVED, { hw: 'SUBMITTED', ef: null }],
        [TicketStatus.RESOLVED, { hw: null, ef: 'PENDING_ICT' }],
        [TicketStatus.CLOSED, { hw: 'PROCUREMENT', ef: null }],
        [TicketStatus.CLOSED, { hw: null, ef: 'PENDING_MANAGER' }],
    ])('refuses %s for %o and still runs the next action', async (status, row) => {
        const { ticketRepo, executor } = setup([row]);

        const results = await executor.executeActions(change(status), ticket as never);

        expect(results[0]).toMatchObject({ success: false, error: expect.stringMatching(/belum bisa|tahap akhir/i) });
        expect(results[1]).toMatchObject({ type: ActionType.CHANGE_PRIORITY, success: true });
        expect(ticketRepo.update.mock.calls).toEqual([['t1', { priority: 'HIGH' }]]);
    });

    it.each([
        ['no request flow', TicketStatus.RESOLVED, []],
        ['a request awaiting the requester', TicketStatus.CLOSED, [{ hw: 'AWAITING_USER_CONFIRMATION', ef: null }]],
        ['a finished request', TicketStatus.RESOLVED, [{ hw: null, ef: 'CONFIRMED' }]],
        ['a running request moving to another status', TicketStatus.WAITING_VENDOR, [{ hw: 'SUBMITTED', ef: null }]],
    ])('changes the status with %s', async (_case, status, rows) => {
        const { ticketRepo, executor } = setup(rows);

        const [result] = await executor.executeActions(change(status), ticket as never);

        expect(result.success).toBe(true);
        expect(ticketRepo.update).toHaveBeenCalledWith('t1', { status });
    });
});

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

function setup(runningKind: 'Hardware' | 'E-Form' | null) {
    const ticketRepo = {
        update: jest.fn(),
        findOne: jest.fn(async () => ticket),
        manager: { query: jest.fn(async () => (runningKind ? [{ kind: runningKind }] : [])) },
    };
    const executor = new ActionExecutorService(ticketRepo as never, {} as never, {} as never, { emit: jest.fn() } as never);
    return { ticketRepo, executor };
}

describe('automation "change status" to CANCELLED over a running request (Q20)', () => {
    it.each(['Hardware', 'E-Form'] as const)('refuses it for a running %s request and still runs the next action', async (kind) => {
        const { ticketRepo, executor } = setup(kind);

        const results = await executor.executeActions(actions, ticket as never);

        expect(results[0]).toMatchObject({ type: ActionType.CHANGE_STATUS, success: false });
        expect(results[0].error).toContain(`permintaan ${kind}`);
        expect(results[1]).toMatchObject({ type: ActionType.CHANGE_PRIORITY, success: true });
        expect(ticketRepo.update.mock.calls).toEqual([['t1', { priority: 'HIGH' }]]);
    });

    it('records the refusal in the workflow execution log', async () => {
        const { ticketRepo, executor } = setup('Hardware');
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
        const { ticketRepo, executor } = setup(null);

        const [result] = await executor.executeActions(actions, ticket as never);

        expect(result.success).toBe(true);
        expect(ticketRepo.update).toHaveBeenCalledWith('t1', { status: TicketStatus.CANCELLED });
    });
});

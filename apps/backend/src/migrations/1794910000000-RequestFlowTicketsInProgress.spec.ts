import { QueryRunner } from 'typeorm';
import { RequestFlowTicketsInProgress1794910000000 } from './1794910000000-RequestFlowTicketsInProgress';

describe('RequestFlowTicketsInProgress migration', () => {
    it('moves only request-flow tickets still WAITING_VENDOR and drops their unsent vendor reminders', async () => {
        const queries: string[] = [];
        const query = jest.fn(async (sql: string) => { queries.push(sql); return []; });

        await new RequestFlowTicketsInProgress1794910000000().up({ query } as unknown as QueryRunner);

        expect(queries).toHaveLength(2);
        const [reminders, tickets] = queries;
        expect(reminders).toContain('DELETE FROM "ticket_reminders"');
        expect(reminders).toContain('"isSent" = false');
        expect(reminders).toContain("t.status = 'WAITING_VENDOR'");
        expect(reminders).toContain('"request_flows"');
        expect(tickets).toContain("SET status = 'IN_PROGRESS'");
        expect(tickets).toContain('"vendorVisitReminderId" = NULL');
        // Idempotent: a re-run only matches rows still WAITING_VENDOR, of which there are none left.
        expect(tickets).toContain("WHERE status = 'WAITING_VENDOR'");
        expect(tickets).toContain('FROM "request_flows" rf');
        // Reminders go first, while the tickets still point at them.
        expect(query.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[1]);
    });

    it('down() is a no-op', async () => {
        const query = jest.fn();
        await new RequestFlowTicketsInProgress1794910000000().down({ query } as unknown as QueryRunner);
        expect(query).not.toHaveBeenCalled();
    });
});

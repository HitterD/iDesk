import { DataSource, QueryRunner } from 'typeorm';
import { blocksCancelOverRunningRequest } from './request-flow-status-guard';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const TICKET = '00000000-0000-4000-8000-000000000001';
const OTHER_TICKET = '00000000-0000-4000-8000-000000000002';
const REQUEST = '00000000-0000-4000-8000-0000000000aa';

type Link = 'source' | 'flow' | 'schedule';

/**
 * The cancel guard's SQL on a real Postgres, against TEMP tables shadowing the real ones inside a transaction that is
 * rolled back. Run with TEST_DATABASE_URL=postgres://user:pass@host:5432/db.
 */
maybeDescribe('cancel guard over running requests (integration, real Postgres)', () => {
    let ds: DataSource;

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });

    afterAll(async () => {
        await ds?.destroy();
    });

    async function blocked(table: 'hardware_requests' | 'eform_requests', status: string, link: Link): Promise<boolean> {
        const runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        try {
            await createTables(runner);
            await insertRequest(runner, table, status, link);
            expect(await blocksCancelOverRunningRequest(runner.manager, OTHER_TICKET)).toBe(false);
            return await blocksCancelOverRunningRequest(runner.manager, TICKET);
        } finally {
            await runner.rollbackTransaction();
            await runner.release();
        }
    }

    async function createTables(runner: QueryRunner): Promise<void> {
        for (const ddl of [
            'hardware_requests ("id" uuid, "status" varchar, "sourceTicketId" uuid)',
            'eform_requests ("id" uuid, "status" varchar, "sourceTicketId" uuid)',
            'request_flows ("ticketId" uuid, "hardwareRequestId" uuid, "eformRequestId" uuid)',
            'installation_schedules ("requestId" uuid, "ticketId" uuid)',
        ]) await runner.query(`CREATE TEMP TABLE ${ddl} ON COMMIT DROP`);
    }

    async function insertRequest(runner: QueryRunner, table: string, status: string, link: Link): Promise<void> {
        await runner.query(`INSERT INTO ${table} VALUES ($1, $2, $3)`, [REQUEST, status, link === 'source' ? TICKET : null]);
        if (link === 'schedule') await runner.query(`INSERT INTO installation_schedules VALUES ($1, $2)`, [REQUEST, TICKET]);
        if (link === 'flow') {
            const column = table === 'hardware_requests' ? 'hardwareRequestId' : 'eformRequestId';
            await runner.query(`INSERT INTO request_flows ("ticketId", "${column}") VALUES ($1, $2)`, [TICKET, REQUEST]);
        }
    }

    it.each<[Link, string]>([
        ['flow', 'SUBMITTED'], ['flow', 'INSTALLATION'], ['flow', 'AWAITING_USER_CONFIRMATION'],
        ['source', 'PROCUREMENT'], ['schedule', 'INSTALLATION'],
    ])('blocks a running Hardware request linked by %s (%s)', async (link, status) => {
        await expect(blocked('hardware_requests', status, link)).resolves.toBe(true);
    });

    // Synology NAS and legacy in-app E-Forms share these statuses; the guard does not depend on the form type.
    it.each<[Link, string]>([
        ['flow', 'PENDING_REVIEW'], ['flow', 'AWAITING_SIGNED_UPLOAD'], ['flow', 'PENDING_ICT'],
        ['source', 'PENDING_MANAGER'], ['source', 'PENDING_GM'], ['source', 'AWAITING_CONFIRMATION'],
    ])('blocks a running E-Form request linked by %s (%s)', async (link, status) => {
        await expect(blocked('eform_requests', status, link)).resolves.toBe(true);
    });

    it.each(['REJECTED', 'CANCELLED', 'COMPLETED', 'CLOSED', 'DRAFT'])('lets a %s Hardware request through', async (status) => {
        for (const link of ['flow', 'source', 'schedule'] as const) {
            await expect(blocked('hardware_requests', status, link)).resolves.toBe(false);
        }
    });

    it.each(['CONFIRMED', 'REJECTED', 'CANCELLED', 'DRAFT'])('lets a %s E-Form request through', async (status) => {
        for (const link of ['flow', 'source'] as const) {
            await expect(blocked('eform_requests', status, link)).resolves.toBe(false);
        }
    });
});

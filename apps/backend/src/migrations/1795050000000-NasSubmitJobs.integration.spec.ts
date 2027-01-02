import { DataSource, QueryRunner } from 'typeorm';
import { NasSubmitJobs1795050000000 } from './1795050000000-NasSubmitJobs';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const TICKET = '55555555-5555-4555-8555-555555555555';
const SCHEMA = 'nas_submit_jobs_migration';

/** Runs on real Postgres in a schema of its own, inside a rolled-back transaction. */
maybeDescribe('NasSubmitJobs migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new NasSubmitJobs1795050000000();

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
        await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    });
    afterAll(async () => { await ds?.destroy(); });
    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE SCHEMA ${SCHEMA}`);
        await runner.query(`SET LOCAL search_path TO ${SCHEMA}, public`);
        await runner.query(`CREATE TABLE tickets ("id" uuid PRIMARY KEY, "title" text)`);
        await runner.query(`INSERT INTO tickets VALUES ($1, 'NAS')`, [TICKET]);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('runs twice without error or change, keeping the jobs stored in between', async () => {
        await migration.up(runner);
        await runner.query(`INSERT INTO nas_submit_jobs ("ticketId", "effects") VALUES ($1, '{"created": null}')`, [TICKET]);
        await migration.up(runner);
        const [job] = await runner.query(`SELECT "ticketId", "effects", "attempts", "completedAt", "nextAttemptAt" <= now() AS due FROM nas_submit_jobs`);
        expect(job).toEqual({ ticketId: TICKET, effects: { created: null }, attempts: 0, completedAt: null, due: true });
        const indexes = await runner.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'nas_submit_jobs' ORDER BY 1`, [SCHEMA]);
        expect(indexes.map((i: { indexname: string }) => i.indexname)).toEqual(['IDX_nas_submit_jobs_due', 'IDX_nas_submit_jobs_ticketId', 'nas_submit_jobs_pkey']);
    });

    it('a rollback keeps pending jobs, and the previous app version can still write and delete tickets', async () => {
        await migration.up(runner);
        await runner.query(`INSERT INTO nas_submit_jobs ("ticketId", "effects") VALUES ($1, '{"assign": null}')`, [TICKET]);
        await migration.down();
        await runner.query(`UPDATE tickets SET title = 'NAS 2' WHERE id = $1`, [TICKET]);
        expect(await runner.query('SELECT 1 FROM nas_submit_jobs')).toHaveLength(1);
        await runner.query('DELETE FROM tickets WHERE id = $1', [TICKET]);
        expect(await runner.query('SELECT 1 FROM nas_submit_jobs')).toHaveLength(0);
    });
});

import { DataSource } from 'typeorm';
import { sentBeforeLastEdit } from './signed-form-pick';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const FLOW = '11111111-1111-4111-8111-111111111111';
const OLDER = '22222222-2222-4222-8222-222222222222';
const NEWER = '33333333-3333-4333-8333-333333333333';

/** The message time has no zone, the revision time has one: only the database knows how to compare them. */
maybeDescribe('sentBeforeLastEdit (integration, real Postgres)', () => {
    let ds: DataSource;
    beforeAll(async () => { ds = await new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL }).initialize(); });
    afterAll(async () => { await ds?.destroy(); });

    it.each(['UTC', 'Asia/Jakarta'])('tells a chat file sent before the last edit from one sent after it (%s)', async (zone) => {
        const runner = ds.createQueryRunner();
        await runner.startTransaction();
        try {
            await runner.query(`SET LOCAL TIME ZONE '${zone}'`);
            await runner.query('CREATE TEMP TABLE ticket_messages (id uuid, "createdAt" timestamp) ON COMMIT DROP');
            await runner.query('CREATE TEMP TABLE request_document_revisions ("flowId" uuid, label varchar, "createdAt" timestamptz) ON COMMIT DROP');
            await runner.query(`INSERT INTO ticket_messages VALUES ($1, now() - interval '10 minutes'), ($2, now() + interval '10 minutes')`, [OLDER, NEWER]);
            await runner.query(`INSERT INTO request_document_revisions VALUES ($1, 'Dibuat dari pengajuan', now() + interval '1 day')`, [FLOW]);
            expect(await sentBeforeLastEdit(runner.manager, FLOW, OLDER)).toBe(false);
            await runner.query(`INSERT INTO request_document_revisions VALUES ($1, 'Isian diubah oleh Budi', now())`, [FLOW]);
            expect(await sentBeforeLastEdit(runner.manager, FLOW, OLDER)).toBe(true);
            expect(await sentBeforeLastEdit(runner.manager, FLOW, NEWER)).toBe(false);
        } finally {
            await runner.rollbackTransaction();
            await runner.release();
        }
    });
});

import { DataSource, QueryRunner } from 'typeorm';
import { EformVpnTtd20271795040000000 } from './1795040000000-EformVpnTtd2027';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const KADIV_ID = '55555555-5555-4555-8555-555555555555';

/** Runs on real Postgres against TEMP tables inside a rolled-back transaction. */
maybeDescribe('EformVpnTtd2027 migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new EformVpnTtd20271795040000000();

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });
    afterAll(async () => { await ds?.destroy(); });
    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE TEMP TABLE request_flows ("kind" varchar(16) NOT NULL, "managerId" uuid, "gmId" uuid, "signerPolicy" varchar(16)) ON COMMIT DROP`);
        await runner.query(`INSERT INTO request_flows ("kind", "signerPolicy") VALUES ('EFORM', 'STANDARD')`);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('leaves existing rows NULL with no backfill and runs idempotently twice', async () => {
        await migration.up(runner);
        await migration.up(runner);
        const rows = await runner.query(
            `SELECT "signerRuleVersion" AS v, "kadivId" AS id, "kadivName" AS n, "kadivJobTitle" AS t FROM request_flows`,
        );
        expect(rows).toEqual([{ v: null, id: null, n: null, t: null }]);
        const idx = await runner.query(
            `SELECT indexname FROM pg_indexes WHERE tablename = 'request_flows' AND indexname = 'IDX_request_flows_kadivId'`,
        );
        expect(idx).toHaveLength(1);
    });

    it('allows the previous app version to insert safely after up() and down(), while preserving VPN_2027 data', async () => {
        await migration.up(runner);
        await runner.query(
            `UPDATE request_flows SET "signerRuleVersion" = 'VPN_2027', "kadivId" = $1, "kadivName" = 'Raka Putra', "kadivJobTitle" = 'Kepala Divisi Operasional'`,
            [KADIV_ID],
        );
        await migration.down();
        await runner.query(`INSERT INTO request_flows ("kind", "signerPolicy") VALUES ('EFORM', 'GM_ONLY')`);
        const rows = await runner.query(
            `SELECT "signerPolicy" AS p, "signerRuleVersion" AS v, "kadivId" AS id, "kadivName" AS n FROM request_flows ORDER BY "signerPolicy" DESC`,
        );
        expect(rows).toEqual([
            { p: 'STANDARD', v: 'VPN_2027', id: KADIV_ID, n: 'Raka Putra' },
            { p: 'GM_ONLY', v: null, id: null, n: null },
        ]);
    });
});

import { DataSource, QueryRunner } from 'typeorm';
import { EformSignerPolicy1795030000000 } from './1795030000000-EformSignerPolicy';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** On a real Postgres, against TEMP tables standing in for prod's, inside a transaction that is rolled back. */
maybeDescribe('EformSignerPolicy migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new EformSignerPolicy1795030000000();

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });
    afterAll(async () => { await ds?.destroy(); });
    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE TEMP TABLE users ("fullName" varchar NOT NULL) ON COMMIT DROP`);
        await runner.query(`CREATE TEMP TABLE request_flows ("kind" varchar(16) NOT NULL) ON COMMIT DROP`);
        await runner.query(`INSERT INTO users VALUES ('LAMA')`);
        await runner.query(`INSERT INTO request_flows VALUES ('EFORM')`);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('existing accounts are "Otomatis", existing requests stay without a rule, and it can run twice', async () => {
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.query(`SELECT "eformSignerMode" AS m FROM users`)).toEqual([{ m: 'AUTO' }]);
        expect(await runner.query(`SELECT "signerPolicy" AS p FROM request_flows`)).toEqual([{ p: null }]);
    });

    it('the previous app version still writes after up() and down(), and the admin choice is kept', async () => {
        await migration.up(runner);
        await runner.query(`UPDATE users SET "eformSignerMode" = 'GM_ONLY'`);
        await migration.down();
        await runner.query(`INSERT INTO users ("fullName") VALUES ('BARU')`);
        await runner.query(`INSERT INTO request_flows ("kind") VALUES ('EFORM')`);
        expect(await runner.query(`SELECT "eformSignerMode" AS m FROM users ORDER BY 1`)).toEqual([{ m: 'AUTO' }, { m: 'GM_ONLY' }]);
    });
});

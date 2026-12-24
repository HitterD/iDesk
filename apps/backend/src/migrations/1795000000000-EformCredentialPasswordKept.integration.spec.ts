import { DataSource, QueryRunner } from 'typeorm';
import { EformCredentialPasswordKept1795000000000 } from './1795000000000-EformCredentialPasswordKept';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** On a real Postgres, against a TEMP table with the columns prod has today, inside a transaction that is rolled back. */
maybeDescribe('EformCredentialPasswordKept migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new EformCredentialPasswordKept1795000000000();
    /** The insert of the app version before this migration: it knows nothing about "passwordKept". */
    const oldInsert = () => runner.query(
        `INSERT INTO eform_credentials ("encryptedUsername", "iv", "authTag", "encryptedPassword", "passwordIv", "passwordAuthTag") VALUES ('u', 'i', 't', 'p', 'pi', 'pt')`,
    );

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });
    afterAll(async () => { await ds?.destroy(); });

    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE TEMP TABLE eform_credentials ("encryptedUsername" text NOT NULL, "iv" varchar NOT NULL, "authTag" varchar NOT NULL,
            "encryptedPassword" text NOT NULL, "passwordIv" varchar NOT NULL, "passwordAuthTag" varchar NOT NULL) ON COMMIT DROP`);
        await oldInsert();
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('keeps the old rows, can run twice, and accepts a row without a password', async () => {
        await migration.up(runner);
        await migration.up(runner);
        await runner.query(`INSERT INTO eform_credentials ("encryptedUsername", "iv", "authTag", "passwordKept") VALUES ('u2', 'i', 't', true)`);
        const rows = await runner.query(`SELECT "encryptedUsername" AS u, "encryptedPassword" AS p, "passwordKept" AS kept FROM eform_credentials ORDER BY 1`);
        expect(rows).toEqual([{ u: 'u', p: 'p', kept: false }, { u: 'u2', p: null, kept: true }]);
    });

    it('the previous app version still writes, and down() loses no row', async () => {
        await migration.up(runner);
        await runner.query(`INSERT INTO eform_credentials ("encryptedUsername", "iv", "authTag", "passwordKept") VALUES ('u2', 'i', 't', true)`);
        await migration.down();
        await oldInsert();
        expect(await runner.query(`SELECT count(*)::int AS n FROM eform_credentials`)).toEqual([{ n: 3 }]);
    });
});

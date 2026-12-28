import { DataSource, QueryRunner } from 'typeorm';
import { SignedUploadEndDate1795020000000 } from './1795020000000-SignedUploadEndDate';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** On a real Postgres, against a TEMP table with the columns prod has today, inside a transaction that is rolled back. */
maybeDescribe('SignedUploadEndDate migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new SignedUploadEndDate1795020000000();
    /** The insert of the app version before this migration. */
    const oldInsert = (version: number) => runner.query(`INSERT INTO eform_signed_uploads ("version", "status", "files") VALUES ($1, 'PENDING_REVIEW', '[]')`, [version]);

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });
    afterAll(async () => { await ds?.destroy(); });

    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE TEMP TABLE eform_signed_uploads ("version" int NOT NULL, "status" varchar(32) NOT NULL, "files" jsonb NOT NULL) ON COMMIT DROP`);
        await oldInsert(1);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('old rows stay unknown, "no end date" differs from unknown, and it can run twice', async () => {
        await migration.up(runner);
        await migration.up(runner);
        await runner.query(`INSERT INTO eform_signed_uploads ("version", "status", "files", "signedEndDate") VALUES (2, 'VALIDATED', '[]', '2027-12-31'), (3, 'VALIDATED', '[]', '')`);
        expect(await runner.query(`SELECT "version" AS v, "signedEndDate" AS d FROM eform_signed_uploads ORDER BY 1`)).toEqual([{ v: 1, d: null }, { v: 2, d: '2027-12-31' }, { v: 3, d: '' }]);
    });

    it('the previous app version still writes after up() and down(), and no date is lost', async () => {
        await migration.up(runner);
        await runner.query(`UPDATE eform_signed_uploads SET "signedEndDate" = '2027-12-31'`);
        await migration.down();
        await oldInsert(2);
        expect(await runner.query(`SELECT count(*)::int AS n, count("signedEndDate")::int AS d FROM eform_signed_uploads`)).toEqual([{ n: 2, d: 1 }]);
    });
});

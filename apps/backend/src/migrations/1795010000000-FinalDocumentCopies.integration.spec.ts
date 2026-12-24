import { DataSource, QueryRunner } from 'typeorm';
import { FinalDocumentCopies1795010000000 } from './1795010000000-FinalDocumentCopies';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** On a real Postgres, against a TEMP table with the columns prod has today, inside a transaction that is rolled back. */
maybeDescribe('FinalDocumentCopies migration (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const migration = new FinalDocumentCopies1795010000000();
    /** The insert of the app version before this migration. */
    const oldInsert = (version: number) => runner.query(
        `INSERT INTO request_document_revisions ("version", "kind", "label", "finalPdfName") VALUES ($1, 'FIN', 'Final', 'a.pdf')`, [version],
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
        await runner.query(`CREATE TEMP TABLE request_document_revisions ("version" int NOT NULL, "kind" varchar(8) NOT NULL,
            "label" varchar(200) NOT NULL, "finalPdfName" varchar) ON COMMIT DROP`);
        await oldInsert(1);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    it('keeps the old rows, can run twice, and stores what a new final document needs', async () => {
        await migration.up(runner);
        await migration.up(runner);
        await runner.query(`INSERT INTO request_document_revisions ("version", "kind", "label", "finalPdfName", "fullPdfName", "documentForm", "correctionReason", "signedFormSource")
            VALUES (2, 'FIN', 'Final', 'b.pdf', 'b.pdf.enc', 'OVERLAY', 'IP salah', '{"kind":"UPLOAD","version":1}')`);
        const rows = await runner.query(`SELECT "version" AS v, "fullPdfName" AS f, "documentForm" AS d, "signedFormSource" AS s FROM request_document_revisions ORDER BY 1`);
        expect(rows).toEqual([
            { v: 1, f: null, d: null, s: null },
            { v: 2, f: 'b.pdf.enc', d: 'OVERLAY', s: { kind: 'UPLOAD', version: 1 } },
        ]);
    });

    it('the previous app version still writes after up() and down(), and no row or pointer is lost', async () => {
        await migration.up(runner);
        await runner.query(`UPDATE request_document_revisions SET "fullPdfName" = 'a.pdf.enc'`);
        await migration.down();
        await oldInsert(2);
        expect(await runner.query(`SELECT count(*)::int AS n, count("fullPdfName")::int AS f FROM request_document_revisions`)).toEqual([{ n: 2, f: 1 }]);
    });
});

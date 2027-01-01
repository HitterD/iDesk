import { DataSource, type EntityManager, type QueryRunner } from 'typeorm';
import { documentNumberError, highestSequence, lockDocumentNumbering, nextDocumentNumber } from './eform-document-number';
import { EFormType } from './entities/eform-request.entity';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const SCHEMA = 'eform_num_conc_test';
const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const ID_3 = '33333333-3333-4333-8333-333333333333';

/**
 * Concurrency & SQL integration tests for e-form document numbering against real Postgres.
 * Uses an isolated schema (`eform_num_conc_test`) dropped on teardown so no live tables are touched.
 * Run with TEST_DATABASE_URL=postgres://user:pass@host:5432/db.
 */
maybeDescribe('eform-document-number concurrency (integration, real Postgres)', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
    await ds.initialize();
    await ds.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    await ds.query(`CREATE SCHEMA "${SCHEMA}"`);
    await ds.query(`
      CREATE TABLE "${SCHEMA}"."eform_requests" (
        "id" uuid PRIMARY KEY,
        "formType" text NOT NULL,
        "documentNumber" text,
        CONSTRAINT "UQ_eform_requests_documentNumber" UNIQUE ("documentNumber")
      )
    `);
  });

  afterAll(async () => {
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
      await ds.destroy();
    }
  });

  beforeEach(async () => {
    await ds.query(`TRUNCATE TABLE "${SCHEMA}"."eform_requests"`);
  });

  async function withSession<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    const runner: QueryRunner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`SET LOCAL search_path TO "${SCHEMA}"`);
      const result = await work(runner.manager);
      await runner.commitTransaction();
      return result;
    } catch (err) {
      await runner.rollbackTransaction();
      throw err;
    } finally {
      await runner.release();
    }
  }

  it('serializes concurrent ICT edits under pg_advisory_xact_lock so jump limit 20 sees committed highest', async () => {
    await ds.query(
      `INSERT INTO "${SCHEMA}"."eform_requests" ("id", "formType", "documentNumber") VALUES
        ($1, 'VPN', 'F/ICT/04/0001'), ($2, 'VPN', 'F/ICT/04/0003'), ($3, 'VPN', 'F/ICT/04/0050')`,
      [ID_1, ID_2, ID_3],
    );

    const events: string[] = [];
    let markALocked!: () => void;
    const aLocked = new Promise<void>((resolve) => { markALocked = resolve; });

    const editA = withSession(async (manager) => {
      await lockDocumentNumbering(manager, EFormType.VPN);
      events.push('A:locked');
      markALocked();
      await new Promise((r) => setTimeout(r, 60));
      const highest = await highestSequence(manager, EFormType.VPN);
      expect(documentNumberError(EFormType.VPN, 'F/ICT/04/0004', highest)).toBeNull();
      await manager.query(`UPDATE eform_requests SET "documentNumber" = $1 WHERE "id" = $2`, ['F/ICT/04/0004', ID_3]);
      events.push('A:updated');
    });

    const editB = aLocked.then(() => withSession(async (manager) => {
      events.push('B:waiting');
      await lockDocumentNumbering(manager, EFormType.VPN);
      events.push('B:locked');
      const highest = await highestSequence(manager, EFormType.VPN);
      const err = documentNumberError(EFormType.VPN, 'F/ICT/04/0065', highest);
      if (err) throw new Error(err);
      await manager.query(`UPDATE eform_requests SET "documentNumber" = $1 WHERE "id" = $2`, ['F/ICT/04/0065', ID_1]);
    }));

    const [, bResult] = await Promise.allSettled([editA, editB]);
    expect(bResult.status).toBe('rejected');
    expect((bResult as PromiseRejectedResult).reason.message).toContain('terlalu jauh');
    // Compared with A's last step inside its transaction: Postgres hands B the lock at the same moment it answers A's
    // COMMIT, so B may log first. That B saw the committed 0004 (not 0050) is what the rejection above proves.
    expect(events.indexOf('A:updated')).toBeLessThan(events.indexOf('B:locked'));

    const rows = await ds.query(`SELECT "id", "documentNumber" FROM "${SCHEMA}"."eform_requests" ORDER BY "id"`);
    expect(rows.map((r: { documentNumber: string }) => r.documentNumber)).toEqual(['F/ICT/04/0001', 'F/ICT/04/0003', 'F/ICT/04/0004']);
  });

  it('prevents two concurrent edits from assigning the same number (lock + unique index)', async () => {
    await ds.query(
      `INSERT INTO "${SCHEMA}"."eform_requests" ("id", "formType", "documentNumber") VALUES
        ($1, 'VPN', 'F/ICT/04/0001'), ($2, 'VPN', 'F/ICT/04/0002')`,
      [ID_1, ID_2],
    );

    const raceEdit = (rowId: string, target: string) => withSession(async (manager) => {
      await lockDocumentNumbering(manager, EFormType.VPN);
      const taken = await manager.query(`SELECT 1 FROM eform_requests WHERE "documentNumber" = $1 AND "id" <> $2`, [target, rowId]);
      if (taken.length > 0) throw new Error(`CONFLICT:${target}`);
      await manager.query(`UPDATE eform_requests SET "documentNumber" = $1 WHERE "id" = $2`, [target, rowId]);
      return target;
    });

    const results = await Promise.allSettled([raceEdit(ID_1, 'F/ICT/04/0010'), raceEdit(ID_2, 'F/ICT/04/0010')]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.message).toBe('CONFLICT:F/ICT/04/0010');

    // Also verify the unique index directly refuses duplicate writes when two sessions collide without pre-check.
    await expect(
      ds.query(`UPDATE "${SCHEMA}"."eform_requests" SET "documentNumber" = 'F/ICT/04/0010'`),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('serializes nextDocumentNumber behind a concurrent ICT jump edit so submissions never repeat', async () => {
    await ds.query(
      `INSERT INTO "${SCHEMA}"."eform_requests" ("id", "formType", "documentNumber") VALUES ($1, 'VPN', 'F/ICT/04/0003')`,
      [ID_1],
    );

    let markLocked!: () => void;
    const locked = new Promise<void>((resolve) => { markLocked = resolve; });

    const ictEdit = withSession(async (manager) => {
      await lockDocumentNumbering(manager, EFormType.VPN);
      markLocked();
      await new Promise((r) => setTimeout(r, 40));
      await manager.query(`UPDATE eform_requests SET "documentNumber" = 'F/ICT/04/0020' WHERE "id" = $1`, [ID_1]);
    });

    const submitNext = locked.then(() => withSession(async (manager) => {
      const next = await nextDocumentNumber(manager, EFormType.VPN);
      await manager.query(`INSERT INTO eform_requests ("id", "formType", "documentNumber") VALUES ($1, 'VPN', $2)`, [ID_2, next]);
      return next;
    }));

    const [, issued] = await Promise.all([ictEdit, submitNext]);
    expect(issued).toBe('F/ICT/04/0021');
  });

  it('keeps global per-type numbering past 0009 without yearly reset and isolates other form types', async () => {
    for (let i = 1; i <= 18; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      await ds.query(
        `INSERT INTO "${SCHEMA}"."eform_requests" ("id", "formType", "documentNumber") VALUES ($1, 'VPN', $2)`,
        [id, `F/ICT/04/${String(i).padStart(4, '0')}`],
      );
    }
    await ds.query(
      `INSERT INTO "${SCHEMA}"."eform_requests" ("id", "formType", "documentNumber") VALUES
        ($1, 'WEBSITE', 'F/ICT/04-W/0099'), ($2, 'VPN', 'CUSTOM-2025-0999')`,
      [ID_1, ID_2],
    );

    const nextVpn = await withSession((manager) => nextDocumentNumber(manager, EFormType.VPN));
    expect(nextVpn).toBe('F/ICT/04/0019');
  });
});

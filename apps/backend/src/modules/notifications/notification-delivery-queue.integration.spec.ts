import { DataSource, QueryRunner } from 'typeorm';
import { randomUUID } from 'crypto';
import { NotificationDeliveryQueueService } from './notification-delivery-queue.service';
import { EmailOutboxService } from './email-outbox.service';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const MIN = 60_000;

/**
 * The delivery queue's SQL against real Postgres: which rows are due, the lease that keeps a
 * second server from taking the same row, and the Settings > Email counts and "send all again".
 */
maybeDescribe('Notification delivery queue SQL (integration, real Postgres)', () => {
    let ds: DataSource;
    let runner: QueryRunner;
    const now = new Date('2026-12-17T03:00:00.000Z');
    const ago = (minutes: number) => new Date(now.getTime() - minutes * MIN);

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });
    afterAll(async () => ds?.destroy());

    beforeEach(async () => {
        runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        await runner.query(`CREATE TEMP TABLE notification_logs (
            id uuid PRIMARY KEY, channel varchar NOT NULL, status varchar NOT NULL, "retryCount" int NOT NULL DEFAULT 0,
            "nextAttemptAt" timestamp NULL, "createdAt" timestamp NOT NULL, "errorMessage" varchar NULL
        ) ON COMMIT DROP`);
    });
    afterEach(async () => {
        await runner.rollbackTransaction();
        await runner.release();
    });

    const insert = async (name: string, row: { channel?: string; status: string; retryCount?: number; next?: Date | null; created: Date; error?: string }) => {
        const id = randomUUID();
        await runner.query(
            `INSERT INTO notification_logs (id, channel, status, "retryCount", "nextAttemptAt", "createdAt", "errorMessage") VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [id, row.channel ?? 'EMAIL', row.status, row.retryCount ?? 0, row.next ?? null, row.created, row.error ?? null],
        );
        return [name, id] as const;
    };
    const repo = () => ({ query: (sql: string, params: unknown[]) => runner.query(sql, params) });

    it('claims only rows that are due, and not again while their lease runs', async () => {
        const specs: Array<[string, Parameters<typeof insert>[1]]> = [
            ['dueRetry', { status: 'FAILED', retryCount: 2, next: ago(1), created: ago(60) }],
            ['afterQuietHours', { status: 'PENDING', next: ago(0), created: ago(300) }],
            ['legacyFailed', { status: 'FAILED', next: null, created: ago(120) }],
            ['stuckSending', { status: 'PENDING', next: null, created: ago(30) }],
            ['pushRetry', { channel: 'PUSH', status: 'FAILED', retryCount: 1, next: ago(1), created: ago(10) }],
            ['notYet', { status: 'FAILED', next: new Date(now.getTime() + 5 * MIN), created: ago(10) }],
            ['sendingNow', { status: 'PENDING', next: null, created: ago(2) }],
            ['usedUp', { status: 'FAILED', retryCount: 8, next: ago(1), created: ago(900) }],
            ['pushUsedUp', { channel: 'PUSH', status: 'FAILED', retryCount: 3, next: ago(1), created: ago(30) }],
            ['legacyTooOld', { status: 'FAILED', next: null, created: ago(3 * 24 * 60) }],
            ['stuckInApp', { channel: 'IN_APP', status: 'PENDING', next: null, created: ago(30) }],
            ['sent', { status: 'SENT', next: null, created: ago(5) }],
        ];
        const rows: Record<string, string> = {};
        for (const [name, row] of specs) rows[name] = (await insert(name, row))[1];
        const queue = new NotificationDeliveryQueueService(repo() as any, {} as any, {} as any, {} as any, {} as any, {} as any);

        const claimed = await queue.claimDue(now);
        const names = Object.entries(rows).filter(([, id]) => claimed.includes(id)).map(([name]) => name).sort();
        expect(names).toEqual(['afterQuietHours', 'dueRetry', 'legacyFailed', 'pushRetry', 'stuckSending']);

        expect(await queue.claimDue(now)).toEqual([]);
        // Once the lease runs out (a server died mid-send), the rows are due again.
        expect(await queue.claimDue(new Date(now.getTime() + 11 * MIN))).toEqual(expect.arrayContaining(claimed));
    });

    it('counts waiting and failed emails and sends them all again', async () => {
        await insert('waiting', { status: 'FAILED', retryCount: 3, next: ago(-30), created: ago(60) });
        await insert('quiet', { status: 'PENDING', next: ago(-120), created: ago(10) });
        await insert('failed', { status: 'PERMANENTLY_FAILED', retryCount: 8, created: ago(1000), error: 'connect ETIMEDOUT' });
        await insert('cancelled', { status: 'PERMANENTLY_FAILED', created: ago(100), error: 'Dibatalkan: penerima tidak lagi punya akses ke catatan' });
        await insert('skipped', { status: 'PERMANENTLY_FAILED', created: ago(100), error: 'Dilewati: Email notification is disabled' });
        await insert('tooOld', { status: 'PERMANENTLY_FAILED', created: ago(8 * 24 * 60), error: 'old' });
        await insert('push', { channel: 'PUSH', status: 'PERMANENTLY_FAILED', created: ago(10), error: 'gone' });
        const mail = { queueCounts: jest.fn(async () => ({ waiting: 2, failed: 1 })), retryFailedJobs: jest.fn(async () => 1) };
        const outbox = new EmailOutboxService(repo() as any, mail as any);

        const summary = await outbox.summary(now);
        expect(summary).toMatchObject({ waiting: 2, failed: 1, lastError: 'connect ETIMEDOUT', otherMail: { waiting: 2, failed: 1 } });

        expect(await outbox.resendAll(now)).toEqual({ notifications: 2, otherMail: 1 });
        const back: Array<{ status: string; retryCount: number }> = await runner.query(
            `SELECT status, "retryCount" FROM notification_logs WHERE "nextAttemptAt" = $1`, [now],
        );
        expect(back).toEqual([{ status: 'FAILED', retryCount: 0 }, { status: 'FAILED', retryCount: 0 }]);
        expect((await outbox.summary(now))).toMatchObject({ waiting: 3, failed: 0 });
    });
});

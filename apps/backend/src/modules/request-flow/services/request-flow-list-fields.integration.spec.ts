import { DataSource } from 'typeorm';
import { UserRole } from '../../users/enums/user-role.enum';
import { DevicesAccessService } from './devices-access.service';
import { loadFlowListFields } from './request-flow-list-fields';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const U_REQ = '11111111-1111-4111-8111-111111111111';
const U_GM_ACTIVE = '22222222-2222-4222-8222-222222222222';
const U_GM_INACTIVE = '33333333-3333-4333-8333-333333333333';
const U_ICT = '44444444-4444-4444-8444-444444444444';

const T_MISSED = 'aaaa1111-1111-4111-8111-111111111111';
const T_FUTURE = 'aaaa2222-2222-4222-8222-222222222222';
const T_INPROG = 'aaaa3333-3333-4333-8333-333333333333';
const T_EF_NULL = 'bbbb1111-1111-4111-8111-111111111111';
const T_EF_INACTIVE = 'bbbb2222-2222-4222-8222-222222222222';
const T_EF_ACTIVE = 'bbbb3333-3333-4333-8333-333333333333';
const T_EF_ADMIN_CLOSED = 'bbbb4444-4444-4444-8444-444444444444';
const T_EF_REJECTED = 'bbbb5555-5555-4555-8555-555555555555';
const T_HW_INACTIVE_GM = 'aaaa4444-4444-4444-8444-444444444444';

/**
 * Runs list-loader and approvals SQL against real Postgres using TEMP tables in a rolled-back transaction.
 * Exercises UUID casts, subqueries, missed CONFIRMED schedule detection, and active/inactive GM checks.
 */
maybeDescribe('RequestFlow SQL list & approvals (integration, real Postgres)', () => {
    let ds: DataSource;

    beforeAll(async () => {
        ds = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await ds.initialize();
    });

    afterAll(async () => {
        if (ds?.isInitialized) await ds.destroy();
    });

    async function withSyntheticTables<T>(fn: (runner: ReturnType<DataSource['createQueryRunner']>) => Promise<T>): Promise<T> {
        const runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        try {
            await runner.query(`CREATE TEMP TABLE users ("id" uuid, "fullName" text, "isActive" boolean) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE tickets ("id" uuid, "ticketNumber" text, "title" text, "createdAt" timestamptz, "deletedAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE hardware_requests ("id" uuid, "status" text, "requesterId" uuid, "submittedAt" timestamptz, "approvedAt" timestamptz, "procuredAt" timestamptz, "install_marked_done_at" timestamptz, "completedAt" timestamptz, "updatedAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE hardware_request_activities ("id" uuid, "requestId" uuid, "action" text, "metadata" jsonb, "createdAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE eform_requests ("id" uuid, "status" text, "formType" text, "approvalMode" text, "documentNumber" text, "formData" jsonb, "requesterId" uuid, "requesterName" text, "gmApproverId" uuid, "currentApproverId" uuid, "submittedAt" timestamptz, "gmApprovedAt" timestamptz, "resolvedAt" timestamptz, "updatedAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE eform_approvals ("id" uuid, "eformRequestId" uuid, "role" text, "action" text, "actionAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE eform_signed_uploads ("id" uuid, "eformRequestId" uuid, "status" text, "version" int) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE installation_schedules ("id" uuid, "requestId" uuid, "status" text, "scheduledStart" timestamptz, "scheduledEnd" timestamptz, "startedAt" timestamptz, "createdAt" timestamptz) ON COMMIT DROP`);
            await runner.query(`CREATE TEMP TABLE request_flows ("id" uuid, "ticketId" uuid, "kind" text, "route" text, "returnedReason" text, "managerId" uuid, "kadivId" uuid, "gmId" uuid, "signerRuleVersion" varchar(16), "signerPolicy" varchar(16), "hardwareRequestId" uuid, "eformRequestId" uuid, "reviewedAt" timestamptz, "createdAt" timestamptz, "updatedAt" timestamptz) ON COMMIT DROP`);

            await runner.query(`INSERT INTO users ("id", "fullName", "isActive") VALUES
                ($1, 'Pemohon', true), ($2, 'GM Aktif', true), ($3, 'GM Nonaktif', false), ($4, 'ICT Agent', true)`,
                [U_REQ, U_GM_ACTIVE, U_GM_INACTIVE, U_ICT]);

            const now = new Date();
            const past = new Date(now.getTime() - 48 * 3600_000);
            const future = new Date(now.getTime() + 48 * 3600_000);

            const ticketRows = [
                [T_MISSED, 'HW-MISS-1', 'Printer Missed'],
                [T_FUTURE, 'HW-FUT-1', 'Laptop Future'],
                [T_INPROG, 'HW-RUN-1', 'Router Running'],
                [T_EF_NULL, 'EF-NULL-1', 'VPN Null GM'],
                [T_EF_INACTIVE, 'EF-DEAD-1', 'VPN Inactive GM'],
                [T_EF_ACTIVE, 'EF-OK-1', 'VPN Active GM'],
                [T_EF_ADMIN_CLOSED, 'EF-CLOSE-1', 'VPN Admin Closed'],
                [T_EF_REJECTED, 'EF-REJ-1', 'VPN Rejected'],
                [T_HW_INACTIVE_GM, 'HW-DEAD-GM', 'Laptop Inactive GM'],
            ];
            for (const [id, num, title] of ticketRows) {
                await runner.query(`INSERT INTO tickets ("id", "ticketNumber", "title", "createdAt") VALUES ($1, $2, $3, $4)`, [id, num, title, past]);
            }

            const hr1 = 'cccc1111-1111-4111-8111-111111111111';
            const hr2 = 'cccc2222-2222-4222-8222-222222222222';
            const hr3 = 'cccc3333-3333-4333-8333-333333333333';
            const hr4 = 'cccc4444-4444-4444-8444-444444444444';
            for (const hrId of [hr1, hr2, hr3]) {
                await runner.query(`INSERT INTO hardware_requests ("id", "status", "requesterId", "updatedAt") VALUES ($1, 'INSTALLATION', $2, $3)`, [hrId, U_REQ, now]);
            }
            await runner.query(`INSERT INTO hardware_requests ("id", "status", "requesterId", "updatedAt") VALUES ($1, 'UNDER_REVIEW', $2, $3)`, [hr4, U_REQ, now]);
            await runner.query(
                `INSERT INTO hardware_request_activities ("id", "requestId", "action", "metadata", "createdAt") VALUES ('99991111-1111-4111-8111-111111111111', $1, 'UPDATED', '{"step":"MANAGER"}', $2)`,
                [hr4, past],
            );
            await runner.query(`INSERT INTO installation_schedules ("id", "requestId", "status", "scheduledStart", "scheduledEnd", "createdAt") VALUES
                ('dddd1111-1111-4111-8111-111111111111', $1, 'CONFIRMED', $4, $4, $4),
                ('dddd2222-2222-4222-8222-222222222222', $2, 'CONFIRMED', $5, $5, $4),
                ('dddd3333-3333-4333-8333-333333333333', $3, 'IN_PROGRESS', $4, $4, $4)`,
                [hr1, hr2, hr3, past, future]);

            const ef1 = 'eeee1111-1111-4111-8111-111111111111';
            const ef2 = 'eeee2222-2222-4222-8222-222222222222';
            const ef3 = 'eeee3333-3333-4333-8333-333333333333';
            const ef4 = 'eeee4444-4444-4444-8444-444444444444';
            const ef5 = 'eeee5555-5555-4555-8555-555555555555';
            await runner.query(`INSERT INTO eform_requests ("id", "status", "formType", "approvalMode", "formData", "requesterId", "requesterName", "gmApproverId", "currentApproverId", "updatedAt") VALUES
                ($1, 'PENDING_GM', 'VPN', 'IN_APP', '{}'::jsonb, $6, 'Pemohon', NULL, NULL, $7),
                ($2, 'PENDING_GM', 'VPN', 'IN_APP', '{}'::jsonb, $6, 'Pemohon', $8, $8, $7),
                ($3, 'PENDING_GM', 'VPN', 'IN_APP', '{}'::jsonb, $6, 'Pemohon', $9, $9, $7),
                ($4, 'CANCELLED', 'VPN', 'PAPER_UPLOAD', '{"administrativeClosureReason":"  Bukti TTD belum diterima  "}'::jsonb, $6, 'Pemohon', NULL, NULL, $7),
                ($5, 'REJECTED', 'VPN', 'IN_APP', '{}'::jsonb, $6, 'Pemohon', NULL, NULL, $7)`,
                [ef1, ef2, ef3, ef4, ef5, U_REQ, now, U_GM_INACTIVE, U_GM_ACTIVE]);
            for (const efId of [ef1, ef2, ef3]) {
                await runner.query(`INSERT INTO eform_approvals ("id", "eformRequestId", "role", "action", "actionAt") VALUES (md5($1)::uuid, $1::uuid, 'MANAGER', 'APPROVED', $2)`, [efId, past]);
            }

            await runner.query(`INSERT INTO request_flows ("id", "ticketId", "kind", "route", "hardwareRequestId", "eformRequestId", "gmId", "createdAt", "updatedAt") VALUES
                ('ffff1111-1111-4111-8111-111111111111', $1, 'HARDWARE', 'NONE', $4, NULL, NULL, $10, $10),
                ('ffff2222-2222-4222-8222-222222222222', $2, 'HARDWARE', 'NONE', $5, NULL, NULL, $10, $10),
                ('ffff3333-3333-4333-8333-333333333333', $3, 'HARDWARE', 'NONE', $6, NULL, NULL, $10, $10),
                ('ffff4444-4444-4444-8444-444444444444', $7, 'EFORM', 'MANAGER_GM', NULL, $11, NULL, $10, $10),
                ('ffff5555-5555-4555-8555-555555555555', $8, 'EFORM', 'MANAGER_GM', NULL, $12, $14, $10, $10),
                ('ffff6666-6666-4666-8666-666666666666', $9, 'EFORM', 'MANAGER_GM', NULL, $13, $15, $10, $10),
                ('ffff7777-7777-4777-8777-777777777777', $16, 'HARDWARE', 'MANAGER_GM', $17, NULL, $14, $10, $10),
                ('ffff8888-8888-4888-8888-888888888888', $18, 'EFORM', 'NONE', NULL, $19, NULL, $10, $10),
                ('ffff9999-9999-4999-8999-999999999999', $20, 'EFORM', 'MANAGER_GM', NULL, $21, NULL, $10, $10)`,
                [T_MISSED, T_FUTURE, T_INPROG, hr1, hr2, hr3, T_EF_NULL, T_EF_INACTIVE, T_EF_ACTIVE, now, ef1, ef2, ef3, U_GM_INACTIVE, U_GM_ACTIVE, T_HW_INACTIVE_GM, hr4, T_EF_ADMIN_CLOSED, ef4, T_EF_REJECTED, ef5]);

            return await fn(runner);
        } finally {
            await runner.rollbackTransaction();
            await runner.release();
        }
    }

    it('propagates installScheduleMissed only for past CONFIRMED schedules and routes null/inactive PENDING_GM to review', async () => {
        await withSyntheticTables(async (runner) => {
            const fields = await loadFlowListFields(
                runner.manager,
                [
                    { id: T_MISSED }, { id: T_FUTURE }, { id: T_INPROG },
                    { id: T_EF_NULL }, { id: T_EF_INACTIVE }, { id: T_EF_ACTIVE },
                    { id: T_EF_ADMIN_CLOSED }, { id: T_EF_REJECTED }, { id: T_HW_INACTIVE_GM },
                ],
                { userId: U_ICT, role: UserRole.AGENT_OPERATIONAL_SUPPORT },
            );

            expect(fields.get(T_MISSED)).toMatchObject({ flowPhase: 'install', installScheduleMissed: true });
            expect(fields.get(T_FUTURE)?.installScheduleMissed).toBeUndefined();
            expect(fields.get(T_INPROG)?.installScheduleMissed).toBeUndefined();
            expect(fields.get(T_EF_NULL)).toMatchObject({ flowPhase: 'review', needsMyAction: true });
            expect(fields.get(T_EF_INACTIVE)).toMatchObject({ flowPhase: 'review', needsMyAction: true });
            expect(fields.get(T_EF_ACTIVE)).toMatchObject({ flowPhase: 'appr_gm', needsMyAction: false });
            expect(fields.get(T_EF_ADMIN_CLOSED)).toMatchObject({
                flowPhase: 'rejected',
                flowPhaseLabel: 'Ditutup tanpa pemberian akses',
                administrativeClosureReason: 'Bukti TTD belum diterima',
            });
            expect(fields.get(T_EF_REJECTED)).toMatchObject({ flowPhase: 'rejected', flowPhaseLabel: 'Ditolak' });
            expect(fields.get(T_EF_REJECTED)?.administrativeClosureReason).toBeUndefined();
            expect(fields.get(T_HW_INACTIVE_GM)).toMatchObject({ flowPhase: 'review', needsMyAction: true });
        });
    });

    it('knows a signed form that no longer counts, and a closing that leaves an earlier access standing', async () => {
        await withSyntheticTables(async (runner) => {
            const eform = 'eeee4444-4444-4444-8444-444444444444';
            const read = async () => (await loadFlowListFields(runner.manager, [{ id: T_EF_ADMIN_CLOSED }], { userId: U_ICT, role: UserRole.AGENT_OPERATIONAL_SUPPORT })).get(T_EF_ADMIN_CLOSED);
            await runner.query(`UPDATE eform_requests SET "formData" = "formData" || '{"accessKeptOnClosure":true}'::jsonb WHERE "id" = $1`, [eform]);
            expect(await read()).toMatchObject({ flowPhase: 'rejected', flowPhaseLabel: 'Ditutup tanpa form ber-TTD baru' });

            await runner.query(`UPDATE eform_requests SET "status" = 'AWAITING_SIGNED_UPLOAD' WHERE "id" = $1`, [eform]);
            expect(await read()).toMatchObject({ flowPhase: 'upload', flowPhaseLabel: 'Menunggu form ber-TTD', eformSignedFormStale: false });
            const upload = (version: number, status: string) => runner.query(`INSERT INTO eform_signed_uploads ("eformRequestId", "version", "status") VALUES ($1, $2, $3)`, [eform, version, status]);
            await upload(1, 'STALE');
            expect(await read()).toMatchObject({ flowPhaseLabel: 'Menunggu form ber-TTD baru', eformSignedFormStale: true, eformRevisionRequested: false });
            await upload(2, 'REVISION_REQUESTED');
            expect(await read()).toMatchObject({ flowPhaseLabel: 'Menunggu form ber-TTD', eformSignedFormStale: false, eformRevisionRequested: true });
            // A discarded file says nothing about the request.
            await upload(9, 'DISCARDED');
            expect(await read()).toMatchObject({ eformRevisionRequested: true });
        });
    });

    it('an access that stays after such a closing is listed until it ends, on the date that was given', async () => {
        await withSyntheticTables(async (runner) => {
            const eform = 'eeee4444-4444-4444-8444-444444444444';
            const access = new DevicesAccessService({ query: (sql: string, params?: unknown[]) => runner.query(sql, params) } as never, null as never, null as never, null as never);
            access.now = () => new Date('2027-06-01T03:00:00Z');
            const mine = () => access.myAccess({ userId: U_REQ, role: UserRole.USER, siteId: null, fullName: 'Pemohon' });
            expect(await mine()).toEqual([]);
            await runner.query(`UPDATE eform_requests SET "formData" = "formData" || '{"accessKeptOnClosure":true,"sampaiTanggal":"2027-12-31","givenEndDate":"2027-06-05"}'::jsonb WHERE "id" = $1`, [eform]);
            expect(await mine()).toEqual([expect.objectContaining({ eformId: eform, endDate: '2027-06-05', group: 'soon' })]);
            await runner.query(`UPDATE eform_requests SET "formData" = "formData" || '{"givenEndDate":""}'::jsonb WHERE "id" = $1`, [eform]);
            expect(await mine()).toEqual([expect.objectContaining({ endDate: null, group: 'permanent' })]);
            await runner.query(`UPDATE eform_requests SET "status" = 'CONFIRMED', "formData" = '{"sampaiTanggal":"2027-12-31"}'::jsonb WHERE "id" = $1`, [eform]);
            expect(await mine()).toEqual([expect.objectContaining({ endDate: '2027-12-31' })]);
        });
    });

    it('excludes inactive GM approvals from DevicesAccessService.approvals while returning active GM items', async () => {
        await withSyntheticTables(async (runner) => {
            const access = new DevicesAccessService(
                { query: (sql: string, params?: unknown[]) => runner.query(sql, params) } as never,
                null as never,
                null as never,
                null as never,
            );

            const inactiveApprovals = await access.approvals({ userId: U_GM_INACTIVE, role: UserRole.MANAGER, siteId: null, fullName: 'GM Nonaktif' });
            expect(inactiveApprovals).toEqual([]);

            const activeApprovals = await access.approvals({ userId: U_GM_ACTIVE, role: UserRole.MANAGER, siteId: null, fullName: 'GM Aktif' });
            expect(activeApprovals.map((a) => a.ticketId)).toEqual([T_EF_ACTIVE]);
        });
    });
});

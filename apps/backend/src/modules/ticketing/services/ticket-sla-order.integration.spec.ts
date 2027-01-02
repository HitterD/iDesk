import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { HandlingTeam, Ticket, TicketPriority, TicketSource, TicketStatus, TicketType } from '../entities/ticket.entity';
import { TicketMessage } from '../entities/ticket-message.entity';
import { TicketMessageReaction } from '../entities/ticket-message-reaction.entity';
import { TicketParticipant } from '../entities/ticket-participant.entity';
import { SlaAdjustment } from '../entities/sla-adjustment.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { Department } from '../../users/entities/department.entity';
import { Site } from '../../sites/entities/site.entity';
import { PermissionPreset } from '../../permissions/entities/permission-preset.entity';
import { TicketQueryService } from './ticket-query.service';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const HOUR = 60 * 60 * 1000;

/**
 * SLA sort, projected overdue filter and the Overdue card count against real PostgreSQL: raw aliases,
 * cloned builders with joins, the finished-ticket page offset and the id list predicate.
 */
maybeDescribe('Ticket SLA order and projected overdue (integration, real Postgres)', () => {
    const schemaName = `test_sla_order_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    let ds: DataSource;

    beforeAll(async () => {
        const adminDs = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await adminDs.initialize();
        await adminDs.query(`CREATE SCHEMA "${schemaName}"`);
        await adminDs.destroy();
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema: schemaName, synchronize: true,
            entities: [Ticket, User, Department, Site, TicketMessage, TicketMessageReaction, TicketParticipant, SlaAdjustment, PermissionPreset],
        });
        await ds.initialize();
        await ds.query(`CREATE TABLE "${schemaName}".request_flows ("id" uuid PRIMARY KEY, "ticketId" uuid, "kind" text, "route" text,
            "returnedReason" text, "managerId" uuid, "kadivId" uuid, "gmId" uuid, "signerRuleVersion" varchar(16), "signerPolicy" varchar(16), "hardwareRequestId" uuid, "eformRequestId" uuid,
            "reviewedAt" timestamptz, "createdAt" timestamptz, "updatedAt" timestamptz);
            CREATE TABLE "${schemaName}".hardware_requests ("id" uuid PRIMARY KEY, "status" text, "requesterId" uuid, "submittedAt" timestamptz, "approvedAt" timestamptz, "procuredAt" timestamptz, "install_marked_done_at" timestamptz, "completedAt" timestamptz, "updatedAt" timestamptz);
            CREATE TABLE "${schemaName}".hardware_request_activities ("id" uuid PRIMARY KEY, "requestId" uuid, "action" text, "metadata" jsonb, "createdAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_requests ("id" uuid PRIMARY KEY, "status" text, "formType" text, "approvalMode" text, "documentNumber" text, "formData" jsonb, "requesterId" uuid, "requesterName" text, "gmApproverId" uuid, "currentApproverId" uuid, "proposedById" uuid, "submittedAt" timestamptz, "gmApprovedAt" timestamptz, "resolvedAt" timestamptz, "updatedAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_approvals ("id" uuid PRIMARY KEY, "eformRequestId" uuid, "role" text, "action" text, "actionAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_signed_uploads ("id" uuid PRIMARY KEY, "eformRequestId" uuid, "status" text, "version" int);
            CREATE TABLE "${schemaName}".installation_schedules ("id" uuid PRIMARY KEY, "ticketId" uuid, "requestId" uuid, "status" text, "scheduledStart" timestamptz, "scheduledEnd" timestamptz, "startedAt" timestamptz, "createdAt" timestamptz)`);
    });

    afterAll(async () => {
        if (ds?.isInitialized) {
            await ds.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
            await ds.destroy();
        }
    });

    // Wall-clock SLA so projections are createdAt + minutes: CRITICAL 2 h, HIGH 8 h, LOW 48 h.
    const slaClock = {
        snapshot: jest.fn(async () => ({
            schedule: {},
            configs: new Map([
                ['CRITICAL', { priority: 'CRITICAL', resolutionTimeMinutes: 120, businessHoursOnly: false }],
                ['HIGH', { priority: 'HIGH', resolutionTimeMinutes: 480, businessHoursOnly: false }],
                ['LOW', { priority: 'LOW', resolutionTimeMinutes: 2880, businessHoursOnly: false }],
            ]),
        })),
    };

    async function seed(repo: Repository<Ticket>, siteId: string, userId: string) {
        const now = Date.now();
        const base = { description: '-', category: 'ORACLE_REQUEST', source: TicketSource.WEB, ticketType: TicketType.ORACLE_REQUEST,
            handlingTeam: HandlingTeam.ORACLE_DEV, siteId, userId };
        const rows: Array<[string, Partial<Ticket>]> = [
            // Open, never started, created 5 h ago: CRITICAL projected 3 h late, LOW still has 43 h.
            ['OPEN-CRIT-LATE', { status: TicketStatus.TODO, priority: TicketPriority.CRITICAL, createdAt: new Date(now - 5 * HOUR) }],
            ['OPEN-LOW-AHEAD', { status: TicketStatus.TODO, priority: TicketPriority.LOW, createdAt: new Date(now - 5 * HOUR) }],
            // Running clock, 1 h late (the stored flag already counts it).
            ['RUN-LATE', { status: TicketStatus.IN_PROGRESS, priority: TicketPriority.HIGH, createdAt: new Date(now - 9 * HOUR),
                slaStartedAt: new Date(now - 9 * HOUR), slaTarget: new Date(now - 1 * HOUR), isOverdue: true }],
            ['RUN-AHEAD', { status: TicketStatus.IN_PROGRESS, priority: TicketPriority.HIGH, createdAt: new Date(now - 2 * HOUR),
                slaStartedAt: new Date(now - 2 * HOUR), slaTarget: new Date(now + 6 * HOUR) }],
            ['VENDOR', { status: TicketStatus.WAITING_VENDOR, priority: TicketPriority.CRITICAL, createdAt: new Date(now - 30 * HOUR),
                slaStartedAt: new Date(now - 30 * HOUR), slaRemainingMinutes: 45 }],
            ['DONE-OLD', { status: TicketStatus.RESOLVED, priority: TicketPriority.CRITICAL, createdAt: new Date(now - 40 * HOUR) }],
            ['DONE-NEW', { status: TicketStatus.CLOSED, priority: TicketPriority.LOW, createdAt: new Date(now - 20 * HOUR) }],
        ];
        await repo.save(rows.map(([ticketNumber, fields]) => repo.create({ ...base, ...fields, ticketNumber, title: ticketNumber })));
    }

    async function withSeeded(fn: (service: TicketQueryService, siteId: string) => Promise<void>) {
        const runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        try {
            await runner.query(`SET LOCAL search_path TO "${schemaName}", public`);
            const site = await runner.manager.getRepository(Site).save({ code: 'SPJ', name: 'Site SPJ' });
            const user = await runner.manager.getRepository(User).save({ email: 'ani@spj.test', fullName: 'Ani', role: UserRole.USER, siteId: site.id, isActive: true });
            const ticketRepo = runner.manager.getRepository(Ticket);
            await seed(ticketRepo, site.id, user.id);
            const cache = { getOrSet: (_k: string, f: () => unknown) => f() };
            await fn(new TicketQueryService(ticketRepo, {} as any, cache as any, undefined, slaClock as any), site.id);
        } finally {
            await runner.rollbackTransaction();
            await runner.release();
        }
    }

    const numbers = (page: { data: Ticket[] }) => page.data.map((ticket) => ticket.ticketNumber);

    it('sorts the developer queue by SLA, nearest first, finished last, across pages', async () => {
        await withSeeded(async (service, siteId) => {
            const first = await service.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteId, { sortBy: 'sla', sortOrder: 'ASC', page: 1, limit: 4 });
            const second = await service.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteId, { sortBy: 'sla', sortOrder: 'ASC', page: 2, limit: 4 });

            expect(numbers(first)).toEqual(['OPEN-CRIT-LATE', 'RUN-LATE', 'RUN-AHEAD', 'OPEN-LOW-AHEAD']);
            expect(numbers(second)).toEqual(['VENDOR', 'DONE-NEW', 'DONE-OLD']);
            expect(first.meta).toMatchObject({ total: 7, totalPages: 2, hasNextPage: true });
        });
    });

    it('flips to farthest first and keeps the groups in place', async () => {
        await withSeeded(async (service, siteId) => {
            const page = await service.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteId, { sortBy: 'sla', sortOrder: 'DESC', limit: 20 });

            expect(numbers(page)).toEqual(['OPEN-LOW-AHEAD', 'RUN-AHEAD', 'RUN-LATE', 'OPEN-CRIT-LATE', 'VENDOR', 'DONE-NEW', 'DONE-OLD']);
        });
    });

    it('counts and lists open tickets whose projected deadline passed as overdue', async () => {
        await withSeeded(async (service, siteId) => {
            const stats = await service.getQueueStats('oracle', '99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteId);
            const list = await service.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteId, { overdue: true, sortBy: 'sla', sortOrder: 'ASC' });

            expect(stats.overdue).toBe(2);
            expect(numbers(list)).toEqual(['OPEN-CRIT-LATE', 'RUN-LATE']);
            expect(list.data.every((ticket) => ticket.isOverdue)).toBe(true);
        });
    });

    it('keeps the IT Support list in step with the same rules', async () => {
        await withSeeded(async (service, siteId) => {
            const page = await service.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.MANAGER, siteId, { allTeams: true, sortBy: 'sla', sortOrder: 'ASC', limit: 3 });
            const overdue = await service.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.MANAGER, siteId, { allTeams: true, overdue: true });

            expect(numbers(page)).toEqual(['OPEN-CRIT-LATE', 'RUN-LATE', 'RUN-AHEAD']);
            expect(page.meta.total).toBe(7);
            expect(numbers(overdue).sort()).toEqual(['OPEN-CRIT-LATE', 'RUN-LATE']);
        });
    });
});

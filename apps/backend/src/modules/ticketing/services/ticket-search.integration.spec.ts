import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { Ticket, TicketPriority, TicketSource, TicketStatus, TicketType, HandlingTeam } from '../entities/ticket.entity';
import { TicketMessage } from '../entities/ticket-message.entity';
import { TicketMessageReaction } from '../entities/ticket-message-reaction.entity';
import { TicketParticipant } from '../entities/ticket-participant.entity';
import { SlaAdjustment } from '../entities/sla-adjustment.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { Department } from '../../users/entities/department.entity';
import { Site } from '../../sites/entities/site.entity';
import { PermissionPreset } from '../../permissions/entities/permission-preset.entity';
import { RequesterLookupService } from '../../users/requester-lookup.service';
import { TicketQueryService } from './ticket-query.service';
import { SearchService } from '../../search/search.service';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/**
 * Runs TicketQueryService (IT Support + Dev Queue) and RequesterLookupService against real PostgreSQL.
 * Catches PostgreSQL-only errors such as unquoted reserved-keyword aliases (user."fullName") and
 * Indonesian FTS + department/ticket-scope subquery behavior.
 */
maybeDescribe('Ticket search & requester lookup SQL (integration, real Postgres)', () => {
    const schemaName = `test_ticket_search_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    let ds: DataSource;

    beforeAll(async () => {
        const adminDs = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await adminDs.initialize();
        await adminDs.query(`CREATE SCHEMA "${schemaName}"`);
        await adminDs.destroy();

        ds = new DataSource({
            type: 'postgres',
            url: process.env.TEST_DATABASE_URL,
            schema: schemaName,
            synchronize: true,
            entities: [
                Ticket,
                User,
                Department,
                Site,
                TicketMessage,
                TicketMessageReaction,
                TicketParticipant,
                SlaAdjustment,
                PermissionPreset,
            ],
        });
        await ds.initialize();

        await ds.query(`
            CREATE TABLE "${schemaName}".request_flows (
                "id" uuid PRIMARY KEY,
                "ticketId" uuid,
                "kind" text,
                "route" text,
                "returnedReason" text,
                "managerId" uuid,
                "kadivId" uuid,
                "gmId" uuid,
                "signerRuleVersion" varchar(16),
                "signerPolicy" varchar(16),
                "hardwareRequestId" uuid,
                "eformRequestId" uuid,
                "reviewedAt" timestamptz,
                "createdAt" timestamptz,
                "updatedAt" timestamptz
            );
            CREATE TABLE "${schemaName}".hardware_requests ("id" uuid PRIMARY KEY, "status" text, "requesterId" uuid, "submittedAt" timestamptz, "approvedAt" timestamptz, "procuredAt" timestamptz, "install_marked_done_at" timestamptz, "completedAt" timestamptz, "updatedAt" timestamptz);
            CREATE TABLE "${schemaName}".hardware_request_activities ("id" uuid PRIMARY KEY, "requestId" uuid, "action" text, "metadata" jsonb, "createdAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_requests ("id" uuid PRIMARY KEY, "status" text, "formType" text, "approvalMode" text, "documentNumber" text, "formData" jsonb, "requesterId" uuid, "requesterName" text, "gmApproverId" uuid, "currentApproverId" uuid, "proposedById" uuid, "submittedAt" timestamptz, "gmApprovedAt" timestamptz, "resolvedAt" timestamptz, "updatedAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_approvals ("id" uuid PRIMARY KEY, "eformRequestId" uuid, "role" text, "action" text, "actionAt" timestamptz);
            CREATE TABLE "${schemaName}".eform_signed_uploads ("id" uuid PRIMARY KEY, "eformRequestId" uuid, "status" text, "version" int);
            CREATE TABLE "${schemaName}".installation_schedules ("id" uuid PRIMARY KEY, "ticketId" uuid, "requestId" uuid, "status" text, "scheduledStart" timestamptz, "scheduledEnd" timestamptz, "startedAt" timestamptz, "createdAt" timestamptz);
        `);
    });

    afterAll(async () => {
        if (ds?.isInitialized) {
            await ds.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
            await ds.destroy();
        }
    });

    async function withSeeded<T>(
        fn: (ctx: {
            ticketQuery: TicketQueryService;
            requesterLookup: RequesterLookupService;
            search: SearchService;
            siteSpjId: string;
            siteKrwId: string;
            aniId: string;
            budiId: string;
            citraId: string;
            dinaId: string;
            ekoId: string;
        }) => Promise<T>,
    ): Promise<T> {
        const runner = ds.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        try {
            await runner.query(`SET LOCAL search_path TO "${schemaName}", public`);

            const siteRepo = runner.manager.getRepository(Site);
            const deptRepo = runner.manager.getRepository(Department);
            const userRepo = runner.manager.getRepository(User);
            const ticketRepo = runner.manager.getRepository(Ticket);

            const spj = await siteRepo.save(siteRepo.create({ code: 'SPJ', name: 'Site SPJ' }));
            const krw = await siteRepo.save(siteRepo.create({ code: 'KRW', name: 'Site KRW' }));
            const skd = await siteRepo.save(siteRepo.create({ code: 'SKD', name: 'Site SKD', handledBySiteId: spj.id }));

            const deptFin = await deptRepo.save(deptRepo.create({ code: 'FIN', name: 'Finance Accounting', siteId: spj.id }));
            const deptOps = await deptRepo.save(deptRepo.create({ code: 'OPS', name: 'Plant Operations', siteId: krw.id }));
            const deptHr = await deptRepo.save(deptRepo.create({ code: 'HRD', name: 'Human Capital', siteId: krw.id }));
            const deptSkd = await deptRepo.save(deptRepo.create({ code: 'SKD', name: 'Sukodono Ops', siteId: skd.id }));

            const ani = await userRepo.save(userRepo.create({
                email: 'ani@spj.test',
                fullName: 'Ani Lestari',
                employeeId: 'SJA-77123',
                role: UserRole.USER,
                siteId: spj.id,
                departmentId: deptFin.id,
                isActive: true,
            }));
            const budi = await userRepo.save(userRepo.create({
                email: 'budi.santoso@krw.test',
                fullName: 'Budi Santoso',
                role: UserRole.USER,
                siteId: krw.id,
                departmentId: deptOps.id,
                isActive: true,
            }));
            const citra = await userRepo.save(userRepo.create({
                email: 'citra@krw.test',
                fullName: 'Citra Dewi',
                role: UserRole.USER,
                siteId: krw.id,
                departmentId: deptHr.id,
                isActive: true,
            }));
            const bagas = await userRepo.save(userRepo.create({
                email: 'bagas.santoso@spj.test',
                fullName: 'Bagas Santoso',
                role: UserRole.USER,
                siteId: spj.id,
                departmentId: deptFin.id,
                isActive: true,
            }));
            // Delegated user: profile stays at SKD while IT ticket is routed to SPJ.
            const dina = await userRepo.save(userRepo.create({
                email: 'dina.sukodono@skd.test',
                fullName: 'Dina Sukodono',
                role: UserRole.USER,
                siteId: skd.id,
                departmentId: deptSkd.id,
                isActive: true,
            }));
            // User with dev ticketType under non-dev OPS_SUPPORT handlingTeam at KRW.
            const eko = await userRepo.save(userRepo.create({
                email: 'eko.ops@krw.test',
                fullName: 'Eko OpsOnly',
                role: UserRole.USER,
                siteId: krw.id,
                departmentId: deptOps.id,
                isActive: true,
            }));

            await ticketRepo.save([
                ticketRepo.create({
                    ticketNumber: '081226-FIN-0001',
                    title: 'Printer lantai dua macet',
                    description: 'Kertas tersangkut di tray utama',
                    category: 'HARDWARE',
                    status: TicketStatus.TODO,
                    priority: TicketPriority.MEDIUM,
                    source: TicketSource.WEB,
                    ticketType: TicketType.SERVICE,
                    handlingTeam: HandlingTeam.OPS_SUPPORT,
                    siteId: spj.id,
                    userId: ani.id,
                }),
                ticketRepo.create({
                    ticketNumber: '081226-FIN-0002',
                    title: 'Monitor kantor kedip',
                    description: 'Layar berkedip saat kabel HDMI tersentuh',
                    category: 'HARDWARE',
                    status: TicketStatus.TODO,
                    priority: TicketPriority.LOW,
                    source: TicketSource.WEB,
                    ticketType: TicketType.SERVICE,
                    handlingTeam: HandlingTeam.OPS_SUPPORT,
                    siteId: spj.id,
                    userId: bagas.id,
                    assignedToId: citra.id,
                }),
                ticketRepo.create({
                    ticketNumber: '081226-FIN-0003',
                    title: 'ERP sync timeout',
                    description: 'Integrasi batch malam terlambat',
                    category: 'ORACLE_REQUEST',
                    status: TicketStatus.IN_PROGRESS,
                    priority: TicketPriority.HIGH,
                    source: TicketSource.WEB,
                    ticketType: TicketType.ORACLE_REQUEST,
                    handlingTeam: HandlingTeam.ORACLE_DEV,
                    siteId: spj.id,
                    userId: ani.id,
                }),
                ticketRepo.create({
                    ticketNumber: '081226-OPS-0004',
                    title: 'Oracle approval workflow macet',
                    description: 'PO tidak bergerak ke tahap GM',
                    category: 'ORACLE_REQUEST',
                    status: TicketStatus.TODO,
                    priority: TicketPriority.CRITICAL,
                    source: TicketSource.WEB,
                    ticketType: TicketType.ORACLE_REQUEST,
                    handlingTeam: HandlingTeam.ORACLE_DEV,
                    siteId: krw.id,
                    userId: budi.id,
                }),
                ticketRepo.create({
                    ticketNumber: '081226-SKD-0005',
                    title: 'Printer gudang SKD rusak',
                    description: 'Tidak bisa cetak surat jalan',
                    category: 'HARDWARE',
                    status: TicketStatus.TODO,
                    priority: TicketPriority.MEDIUM,
                    source: TicketSource.WEB,
                    ticketType: TicketType.SERVICE,
                    handlingTeam: HandlingTeam.OPS_SUPPORT,
                    siteId: spj.id,
                    userId: dina.id,
                }),
                ticketRepo.create({
                    ticketNumber: '081226-OPS-0006',
                    title: 'Tiket tipe oracle tapi tim OPS',
                    description: 'Bukan antrean dev',
                    category: 'GENERAL',
                    status: TicketStatus.TODO,
                    priority: TicketPriority.LOW,
                    source: TicketSource.WEB,
                    ticketType: TicketType.ORACLE_REQUEST,
                    handlingTeam: HandlingTeam.OPS_SUPPORT,
                    siteId: krw.id,
                    userId: eko.id,
                }),
            ]);

            const ticketQuery = new TicketQueryService(
                ticketRepo,
                {} as any,
                { getOrSet: (_k: string, f: () => unknown) => f() } as any,
            );
            const requesterLookup = new RequesterLookupService(userRepo);
            const search = new SearchService(ticketRepo, userRepo, {} as any, {} as any, {} as any, {} as any);

            return await fn({
                ticketQuery,
                requesterLookup,
                search,
                siteSpjId: spj.id,
                siteKrwId: krw.id,
                aniId: ani.id,
                budiId: budi.id,
                citraId: citra.id,
                dinaId: dina.id,
                ekoId: eko.id,
            });
        } finally {
            await runner.rollbackTransaction();
            await runner.release();
        }
    }

    it('executes short (<=3) and long (>3) searches on IT Support queue without reserved-keyword errors', async () => {
        await withSeeded(async ({ ticketQuery, siteSpjId }) => {
            const shortByRequester = await ticketQuery.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.AGENT_OPERATIONAL_SUPPORT, siteSpjId, {
                search: 'Ani',
            });
            expect(shortByRequester.data.map((t) => t.ticketNumber)).toEqual(['081226-FIN-0001']);

            const longByRequester = await ticketQuery.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.AGENT_OPERATIONAL_SUPPORT, siteSpjId, {
                search: 'Bagas Santoso',
            });
            expect(longByRequester.data.map((t) => t.ticketNumber)).toEqual(['081226-FIN-0002']);

            const longByFts = await ticketQuery.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.AGENT_OPERATIONAL_SUPPORT, siteSpjId, {
                search: 'Printer macet',
            });
            expect(longByFts.data.map((t) => t.ticketNumber)).toEqual(['081226-FIN-0001']);
        });
    });

    it('executes short (<=3) and long (>3) searches on Oracle dev queue across sites', async () => {
        await withSeeded(async ({ ticketQuery, siteSpjId }) => {
            const shortByRequester = await ticketQuery.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteSpjId, {
                search: 'Ani',
            });
            expect(shortByRequester.data.map((t) => t.ticketNumber)).toEqual(['081226-FIN-0003']);

            const longByCrossSiteRequester = await ticketQuery.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteSpjId, {
                search: 'Budi Santoso',
            });
            expect(longByCrossSiteRequester.data.map((t) => t.ticketNumber)).toEqual(['081226-OPS-0004']);

            const longByFts = await ticketQuery.findAllPaginatedOracle('99999999-9999-4999-8999-999999999999', UserRole.AGENT_ORACLE, siteSpjId, {
                search: 'approval macet',
            });
            expect(longByFts.data.map((t) => t.ticketNumber)).toEqual(['081226-OPS-0004']);
        });
    });

    it('matches department/email and restricts dev-queue and delegated IT requester lookup to authorized tickets', async () => {
        await withSeeded(async ({ requesterLookup, siteSpjId, aniId, budiId, citraId, dinaId, ekoId }) => {
            const byDept = await requesterLookup.searchRequesters({
                q: 'Finance',
                role: UserRole.AGENT_OPERATIONAL_SUPPORT,
                siteId: siteSpjId,
                crossSite: false,
            });
            expect(byDept.map((u) => u.id)).toContain(aniId);

            // Dev role on oracle queue sees cross-site requester Budi (has ORACLE_DEV ticket),
            // finds by email, and never sees Citra (no ticket) or Eko (ORACLE_REQUEST under non-dev OPS_SUPPORT).
            const devCandidates = await requesterLookup.searchRequesters({
                role: UserRole.AGENT_ORACLE,
                siteId: siteSpjId,
                crossSite: false,
                queue: 'oracle',
            });
            expect(devCandidates.map((u) => u.id).sort()).toEqual([aniId, budiId].sort());
            expect(devCandidates.map((u) => u.id)).not.toContain(citraId);
            expect(devCandidates.map((u) => u.id)).not.toContain(ekoId);

            // Dev role without queue falls back to normal IT site scope, not cross-site dev ticketType.
            const devWithoutQueue = await requesterLookup.searchRequesters({
                ids: [aniId, budiId, ekoId],
                role: UserRole.AGENT_ORACLE,
                siteId: siteSpjId,
                crossSite: false,
            });
            expect(devWithoutQueue.map((u) => u.id)).toEqual([aniId]);

            const byEmail = await requesterLookup.searchRequesters({
                q: 'budi.santoso@krw.test',
                role: UserRole.AGENT_ORACLE,
                siteId: siteSpjId,
                crossSite: false,
                queue: 'oracle',
            });
            expect(byEmail.map((u) => u.id)).toEqual([budiId]);

            const resolvedIds = await requesterLookup.searchRequesters({
                ids: [budiId, citraId],
                role: UserRole.AGENT_ORACLE,
                siteId: siteSpjId,
                crossSite: false,
                queue: 'oracle',
            });
            expect(resolvedIds.map((u) => u.id)).toEqual([budiId]);

            // Site-locked SPJ agent sees delegated SKD requester Dina (ticket.siteId = SPJ),
            // both via search and URL chip resolution, while still excluding KRW users.
            const delegatedSearch = await requesterLookup.searchRequesters({
                q: 'Dina Sukodono',
                role: UserRole.AGENT_OPERATIONAL_SUPPORT,
                siteId: siteSpjId,
                crossSite: false,
            });
            expect(delegatedSearch.map((u) => u.id)).toEqual([dinaId]);

            const siteLocked = await requesterLookup.searchRequesters({
                ids: [aniId, dinaId, budiId, ekoId],
                role: UserRole.AGENT,
                siteId: siteSpjId,
                crossSite: false,
            });
            expect(siteLocked.map((u) => u.id).sort()).toEqual([aniId, dinaId].sort());
        });
    });
    it('finds part of a word, words in any order, a pasted #number, and the requester by NIK, email or department', async () => {
        await withSeeded(async ({ ticketQuery, siteSpjId }) => {
            const numbers = async (search: string) => (await ticketQuery.findAllPaginated('99999999-9999-4999-8999-999999999999', UserRole.AGENT_OPERATIONAL_SUPPORT, siteSpjId, { search }))
                .data.map((t) => t.ticketNumber).sort();

            expect(await numbers('prin')).toEqual(['081226-FIN-0001', '081226-SKD-0005']);
            expect(await numbers('macet printer')).toEqual(['081226-FIN-0001']);
            expect(await numbers('#081226-FIN-0002')).toEqual(['081226-FIN-0002']);
            expect(await numbers('FIN-0002')).toEqual(['081226-FIN-0002']);
            expect(await numbers('77123')).toEqual(['081226-FIN-0001']);
            expect(await numbers('bagas.santoso@spj')).toEqual(['081226-FIN-0002']);
            expect(await numbers('finance')).toEqual(['081226-FIN-0001', '081226-FIN-0002']);
            expect(await numbers('Citra')).toEqual(['081226-FIN-0002']); // PIC name
            expect(await numbers('100%')).toEqual([]);
        });
    });

    it('never sends the resolution note with a ticket: on an e-form it is ICT\'s note to the requester', async () => {
        await withSeeded(async ({ ticketQuery, siteSpjId }) => {
            const page = await ticketQuery.findAllPaginated(randomUUID(), UserRole.ADMIN, null, { page: 1, limit: 1 });
            const id = page.data[0].id;
            const repo = (ticketQuery as unknown as { ticketRepo: { update: Function; createQueryBuilder: Function } }).ticketRepo;
            await repo.update({ id }, { resolutionNote: 'CATATAN-RAHASIA', siteId: siteSpjId, slaTarget: new Date() });
            const list = await ticketQuery.findAllPaginated(randomUUID(), UserRole.MANAGER, null, { page: 1, limit: 100 });
            expect(list.data.map((t: { id: string }) => t.id)).toContain(id);
            const detail = await ticketQuery.findOne(id, { id: randomUUID(), role: UserRole.MANAGER, siteId: siteSpjId });
            expect(JSON.stringify([list, detail])).not.toContain('CATATAN-RAHASIA');
            // The reports ask for it by name.
            const asked = await repo.createQueryBuilder('ticket').addSelect('ticket.resolutionNote').where('ticket.id = :id', { id }).getOne();
            expect(asked.resolutionNote).toBe('CATATAN-RAHASIA');
        });
    });

    it('header search ranks the exact number first and finds people by NIK', async () => {
        await withSeeded(async ({ search, siteSpjId, aniId }) => {
            const agent = { userId: '99999999-9999-4999-8999-999999999999', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: siteSpjId };

            const byNumber = await search.search({ q: '#081226-FIN-0001', scope: ['tickets'], limit: 6 }, [], agent);
            expect(byNumber.tickets[0].ticketNumber).toBe('081226-FIN-0001');

            const byWord = await search.search({ q: 'prin', scope: ['tickets'] }, [], agent);
            expect(byWord.tickets.map((t) => t.ticketNumber).sort()).toEqual(['081226-FIN-0001', '081226-SKD-0005']);

            const people = await search.search({ q: '77123', scope: ['users'] }, [], agent);
            expect(people.users.map((u) => u.id)).toEqual([aniId]);
            expect(people.users[0].employeeId).toBe('SJA-77123');
        });
    });
});

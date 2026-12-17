import { Brackets } from 'typeorm';
import { OVERDUE_SQL, TicketQueryService } from './ticket-query.service';
import { UserRole } from '../../users/enums/user-role.enum';
import { BadRequestException } from '@nestjs/common';

const OPS_SUPPORT_ONLY =
    '(ticket."handlingTeam" = :opsTeam OR ticket."handlingTeam" IS NULL)';
const OPS_SUPPORT_PARAMS = {
    opsTeam: 'OPS_SUPPORT',
};
const ORACLE_ONLY =
    '(ticket."handlingTeam" = :oracleTeam)';
const ORACLE_FILTER_PARAMS = {
    oracleTeam: 'ORACLE_DEV',
};

describe('TicketQueryService', () => {
    let service: any;
    let mockRepo: any;
    let mockQueryBuilder: any;

    beforeEach(() => {
        mockQueryBuilder = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getCount: jest.fn().mockResolvedValue(0),
            getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            getMany: jest.fn().mockResolvedValue([]),
        };

        mockRepo = {
            createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
        };

        service = new TicketQueryService(
            mockRepo,
            {} as any, // slaConfigRepo
            {} as any  // cacheService
        );
    });

    it('should apply excludeCategory, startDate, and endDate filters', async () => {
        const options = {
            excludeCategory: 'Hardware Request',
            startDate: '2023-01-01',
            endDate: '2023-12-31'
        };

        await service.findAllPaginated('user1', UserRole.ADMIN, null, options);

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('ticket.category NOT IN (:...excludeCategories)', { excludeCategories: ['Hardware Request'] });
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('ticket.createdAt >= :startDate', { startDate: '2023-01-01' });
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('ticket.createdAt <= :endDate', { endDate: '2023-12-31' });
    });

    it.each([
        ['RESOLVED,CLOSED', ['RESOLVED', 'CLOSED']],
        ['TODO', ['TODO']],
        [' TODO, IN_PROGRESS, ,WAITING_VENDOR ', ['TODO', 'IN_PROGRESS', 'WAITING_VENDOR']],
    ])('filters status %s using IN', async (status, statuses) => {
        await service.findAllPaginated('user1', UserRole.ADMIN, null, { status });

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
            'ticket.status IN (:...statuses)', { statuses },
        );
    });

    it('rejects an invalid status value', async () => {
        await expect(service.findAllPaginated('user1', UserRole.ADMIN, null, {
            status: 'RESOLVED,FOO',
        })).rejects.toThrow(BadRequestException);
    });

    it('applies the exported overdue predicate when overdue is true', async () => {
        await service.findAllPaginated('user1', UserRole.ADMIN, null, { overdue: true });

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(OVERDUE_SQL);
    });

    it.each([
        ['started TODO past its target', 'TODO', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'SERVICE', false, 1],
        ['started IN_PROGRESS past its target', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'SERVICE', false, 1],
        ['null ticketType still counts as SLA-eligible', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', null, false, 1],
        ['target still ahead', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T13:00:00Z', 'SERVICE', false, 0],
        // Legacy rows got a stored projected target before the clock started; that is not a deadline.
        ['clock never started, stale stored target', 'TODO', null, '2026-10-28T09:00:00Z', 'SERVICE', false, 0],
        ['waiting on a vendor', 'WAITING_VENDOR', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'SERVICE', false, 0],
        ['resolved', 'RESOLVED', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'SERVICE', false, 0],
        ['no target', 'TODO', '2026-10-28T08:00:00Z', null, 'SERVICE', false, 0],
        ['hardware request is excluded even if past target', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'HARDWARE_REQUEST', false, 0],
        ['e-form request is excluded even if past target', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'EFORM_REQUEST', false, 0],
        ['service ticket with request_flows row is excluded', 'IN_PROGRESS', '2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z', 'SERVICE', true, 0],
    ])('OVERDUE_SQL: %s', (_label, status, slaStartedAt, slaTarget, ticketType, hasFlow, expected) => {
        // Execute the production predicate itself; NOW() pinned to 12:00 for the fixture.
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(':memory:');
        try {
            db.exec('CREATE TABLE ticket(id TEXT, status TEXT, "slaStartedAt" TEXT, "slaTarget" TEXT, "ticketType" TEXT)');
            db.exec('CREATE TABLE request_flows("ticketId" TEXT)');
            db.prepare('INSERT INTO ticket VALUES (?, ?, ?, ?, ?)').run('t-1', status, slaStartedAt, slaTarget, ticketType);
            if (hasFlow) {
                db.prepare('INSERT INTO request_flows VALUES (?)').run('t-1');
            }
            const sql = OVERDUE_SQL.replace('NOW()', `'2026-10-28T12:00:00Z'`);
            expect(db.prepare(`SELECT COUNT(*) AS n FROM ticket WHERE ${sql}`).get().n).toBe(expected);
        } finally { db.close(); }
    });

    it('does not add status or overdue filters when absent or false', async () => {
        await service.findAllPaginated('user1', UserRole.ADMIN, null, { overdue: false });

        const predicates = mockQueryBuilder.andWhere.mock.calls.map(([sql]: [string]) => sql);
        expect(predicates.some((sql: string) => sql.includes('ticket.status'))).toBe(false);
        expect(predicates.some((sql: string) => sql.includes('slaTarget'))).toBe(false);
    });

    it('does not filter out handling team for USER role', async () => {
        await service.findAllPaginated('user-1', UserRole.USER, 'site-1');

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
            '(ticket.userId = :userId OR EXISTS (SELECT 1 FROM ticket_participants tp WHERE tp."ticketId" = ticket.id AND tp."userId" = :userId))',
            { userId: 'user-1' },
        );
        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
            OPS_SUPPORT_ONLY,
            OPS_SUPPORT_PARAMS,
        );
    });

    it.each([
        UserRole.ADMIN,
        UserRole.MANAGER,
        UserRole.AGENT,
        UserRole.AGENT_OPERATIONAL_SUPPORT,
        UserRole.AGENT_ADMIN,
        UserRole.AGENT_ORACLE,
    ])('keeps developer queues out of the general paginated list for %s', async (role) => {
        await service.findAllPaginated('actor-1', role, 'site-1');

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
            OPS_SUPPORT_ONLY,
            OPS_SUPPORT_PARAMS,
        );
    });

    it.each([UserRole.ADMIN, UserRole.MANAGER])('lets %s list every team with allTeams', async (role) => {
        await service.findAllPaginated('actor-1', role, null, { allTeams: true });

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(OPS_SUPPORT_ONLY, OPS_SUPPORT_PARAMS);
    });

    it('ignores allTeams for agents so they stay on the IT Support queue', async () => {
        await service.findAllPaginated('agent-1', UserRole.AGENT, 'site-1', { allTeams: true });

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(OPS_SUPPORT_ONLY, OPS_SUPPORT_PARAMS);
    });

    it('narrows the all-teams list to one handling team', async () => {
        await service.findAllPaginated('mgr-1', UserRole.MANAGER, null, { allTeams: true, handlingTeam: 'ORACLE_DEV' });

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('ticket.handlingTeam = :reportTeam', { reportTeam: 'ORACLE_DEV' });
    });

    it('narrows the all-teams list to every developer team with ALL_DEV', async () => {
        await service.findAllPaginated('mgr-1', UserRole.MANAGER, null, { allTeams: true, handlingTeam: 'ALL_DEV' });

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('ticket.handlingTeam IN (:...reportTeams)', { reportTeams: ['ORACLE_DEV', 'WEB_DEV', 'MOBILE_DEV'] });
    });

    it('gives the admin team dashboard every ICT team too, outside Request Center', async () => {
        mockQueryBuilder.take = jest.fn().mockReturnThis();
        await service.findAll('admin-1', UserRole.ADMIN, null);

        const predicates = [...mockQueryBuilder.where.mock.calls, ...mockQueryBuilder.andWhere.mock.calls].map(([sql]: [string]) => sql);
        expect(predicates).not.toContain('(ticket."handlingTeam" = :opsTeam)');
        expect(predicates.some((sql: string) => sql.includes('requestCenterCategories'))).toBe(true);
    });

    it('gives the manager every team on the team dashboard, not only their own tickets', async () => {
        mockQueryBuilder.take = jest.fn().mockReturnThis();
        mockQueryBuilder.orderBy = jest.fn().mockReturnThis();
        await service.findAll('mgr-1', UserRole.MANAGER, null);

        const predicates = [...mockQueryBuilder.where.mock.calls, ...mockQueryBuilder.andWhere.mock.calls].map(([sql]: [string]) => sql);
        expect(predicates.some((sql: string) => sql.includes('ticket.userId = :userId'))).toBe(false);
        expect(predicates).not.toContain('(ticket."handlingTeam" = :opsTeam)');
    });

    it('narrows the board list with the shared search rule when a search is given', async () => {
        mockQueryBuilder.take = jest.fn().mockReturnThis();
        mockQueryBuilder.orderBy = jest.fn().mockReturnThis();
        await service.findAll('admin-1', UserRole.ADMIN, null, undefined, undefined, undefined, 'printer 1043');

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(expect.anything(), { ticketSearch0: '%printer%' });
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(expect.anything(), { ticketSearch1: '%1043%' });
        expect(mockQueryBuilder.take).toHaveBeenCalledWith(500);
    });

    it('keeps the Oracle queue Oracle-only', async () => {
        await service.findAllPaginatedOracle('oracle-1', UserRole.AGENT_ORACLE, 'site-1');

        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
            ORACLE_ONLY,
            ORACLE_FILTER_PARAMS,
        );
    });
});

describe('TicketQueryService request kind filter', () => {
    function build() {
        const qb: any = {
            leftJoinAndSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), take: jest.fn().mockReturnThis(),
            getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        };
        return { qb, service: new TicketQueryService({ createQueryBuilder: jest.fn(() => qb) } as any, {} as any, {} as any) as any };
    }

    it.each([
        ['HARDWARE', expect.stringContaining('rf.kind = :requestKind'), { requestKind: 'HARDWARE' }],
        ['EFORM', expect.stringContaining('rf.kind = :requestKind'), { requestKind: 'EFORM' }],
    ])('requestKind %s returns only that kind of request ticket', async (requestKind, sql, params) => {
        const { qb, service } = build();
        await service.findAllPaginated('u-1', UserRole.AGENT, 'site-1', { requestKind });
        expect(qb.andWhere).toHaveBeenCalledWith(sql, params);
    });

    it('requestKind IT leaves out both request kinds', async () => {
        const { qb, service } = build();
        await service.findAllPaginated('u-1', UserRole.AGENT, 'site-1', { requestKind: 'IT' });
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('NOT EXISTS (SELECT 1 FROM request_flows'));
    });

    it('no requestKind adds no request-type predicate', async () => {
        const { qb, service } = build();
        await service.findAllPaginated('u-1', UserRole.AGENT, 'site-1', {});
        const sqls = qb.andWhere.mock.calls.map(([sql]: [string]) => sql);
        expect(sqls.some((q: string) => q.includes(':requestKind'))).toBe(false);
    });

    it('a requester sees own request tickets in My Tickets (they are not excluded)', async () => {
        const { qb, service } = build();
        await service.findAllPaginated('u-1', UserRole.USER, 'site-1', {});
        const params = qb.andWhere.mock.calls.map(([, p]: [string, any]) => JSON.stringify(p ?? {})).join('|');
        expect(params).not.toContain('HARDWARE_REQUEST');
        expect(params).not.toContain('EFORM_REQUEST');
    });

    it('puts the request kind and phase on each ticket of the page', async () => {
        const { qb, service } = build();
        const manager = { query: jest.fn(async () => [{ ticketId: 't-1', kind: 'EFORM', formType: 'WEBSITE', status: 'PENDING_MANAGER', route: 'MANAGER', returnedReason: null, managerId: 'mgr-1', gmId: null, requesterId: 'r', managerSigned: false, gmSigned: false, hasOpenSchedule: false }]) };
        service.ticketRepo.manager = manager;
        qb.getManyAndCount.mockResolvedValue([[{ id: 't-1', ticketType: 'EFORM_REQUEST' }, { id: 't-2', ticketType: 'SERVICE' }], 2]);
        const page = await service.findAllPaginated('mgr-1', UserRole.MANAGER, 'site-1', {});
        expect(page.data[0]).toMatchObject({ requestKind: 'EFORM', flowPhase: 'appr_mgr', flowPhaseLabel: 'Menunggu Atasan langsung', flowPaused: true, needsMyAction: true });
        expect(page.data[1]).toMatchObject({ requestKind: null, flowPhase: null, needsMyAction: false });
    });

    it('stats follow the type filter', async () => {
        const qb: any = new Proxy({} as any, {
            get(target, prop: string) {
                if (prop === 'getRawOne') return jest.fn().mockResolvedValue({ total: '2' });
                target[prop] ??= jest.fn(() => qb);
                return target[prop];
            },
        });
        const service = new TicketQueryService({ createQueryBuilder: jest.fn(() => qb) } as any, {} as any, {} as any) as any;
        await service.getQueueStats('it-support', 'a-1', UserRole.AGENT, 'site-1', { requestKind: 'HARDWARE' });
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('rf.kind = :requestKind'), { requestKind: 'HARDWARE' });
    });
});

describe('TicketQueryService dashboard stats', () => {
    function createStatsQueryBuilder() {
        return {
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(),
            addGroupBy: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            setParameters: jest.fn().mockReturnThis(),
            leftJoin: jest.fn().mockReturnThis(),
            innerJoin: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({}),
            getRawMany: jest.fn().mockResolvedValue([]),
            getMany: jest.fn().mockResolvedValue([]),
        };
    }

    it('returns critical from activeCritical select, not byPriority', async () => {
        const statusQb = createStatsQueryBuilder();
        statusQb.getRawOne.mockResolvedValue({ total: '8', activeCritical: '2' });
        const priorityQb = createStatsQueryBuilder();
        priorityQb.getRawMany.mockResolvedValue([{ priority: 'CRITICAL', count: '5' }]);
        const service = new TicketQueryService({} as any, {} as any, {} as any);
        jest.spyOn(service as any, 'createFilteredTicketQb')
            .mockImplementation(() => createStatsQueryBuilder())
            .mockReturnValueOnce(statusQb)
            .mockReturnValueOnce(priorityQb);

        const result = await (service as any).computeDashboardStats(UserRole.ADMIN, null);

        expect(result.critical).toBe(2);
        expect(result.byPriority.CRITICAL).toBe(5);
        expect(statusQb.addSelect).toHaveBeenCalledWith(
            `SUM(CASE WHEN ticket.priority = 'CRITICAL' AND ticket.status IN ('TODO', 'IN_PROGRESS', 'WAITING_VENDOR') THEN 1 ELSE 0 END)`,
            'activeCritical',
        );
        expect(statusQb.addSelect).toHaveBeenCalledWith(
            `SUM(CASE WHEN ${OVERDUE_SQL} THEN 1 ELSE 0 END)`, 'overdue',
        );
        expect(priorityQb.andWhere).not.toHaveBeenCalled();
    });
});

describe('TicketQueryService.findOne', () => {
    // A GET must not write: saving here cascaded the requester-filtered messages
    // (internal notes -> ticketId NULL -> 500) and stamped an SLA target on tickets
    // whose clock had not started.
    it('computes a missing SLA target for display without saving the ticket', async () => {
        const ticket = {
            id: 't-1', priority: 'HIGH', createdAt: new Date('2026-10-01T00:00:00Z'), totalPausedMinutes: 0,
            slaTarget: null, userId: 'req-1', siteId: 's-1', handlingTeam: 'OPS_SUPPORT',
            messages: [{ id: 'm1', isInternal: false }, { id: 'm2', isInternal: true }],
            participants: [], user: { id: 'req-1' },
        };
        const ticketRepo = { findOne: jest.fn().mockResolvedValue(ticket), manager: { query: jest.fn().mockResolvedValue([]) }, save: jest.fn() };
        const slaConfigRepo = { findOne: jest.fn().mockResolvedValue({ resolutionTimeMinutes: 60 }) };
        const service = new TicketQueryService(ticketRepo as any, slaConfigRepo as any, {} as any);

        const result = await service.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(ticketRepo.save).not.toHaveBeenCalled();
        expect(result.slaTarget).toEqual(new Date('2026-10-01T01:00:00Z'));
        expect(result.messages.map((m: any) => m.id)).toEqual(['m1']);
    });

    it('names the staff member who filed the ticket, and nothing else about them', async () => {
        const ticket = {
            id: 't-1', priority: 'HIGH', createdAt: new Date(), slaTarget: new Date(), userId: 'req-1', siteId: 's-1',
            handlingTeam: 'OPS_SUPPORT', messages: [], participants: [], user: { id: 'req-1' },
            createdById: 'agent-1',
            createdBy: { id: 'agent-1', fullName: 'Rm Bagastyo', email: 'b@x.id', password: 'hash', phoneNumber: '08' },
        };
        const ticketRepo = { findOne: jest.fn().mockResolvedValue(ticket), manager: { query: jest.fn().mockResolvedValue([]) } };
        const service = new TicketQueryService(ticketRepo as any, { findOne: jest.fn() } as any, {} as any);

        const result = await service.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(ticketRepo.findOne.mock.calls[0][0].relations).toContain('createdBy');
        expect(result.createdBy).toEqual({ id: 'agent-1', fullName: 'Rm Bagastyo' });
    });

    it('never synthesizes SLA target and strips legacy SLA columns for HARDWARE_REQUEST and request_flows tickets', async () => {
        const hwTicket = {
            id: 't-hw', ticketType: 'HARDWARE_REQUEST', priority: 'HIGH', createdAt: new Date('2026-10-01T00:00:00Z'),
            slaTarget: new Date('2026-10-02T00:00:00Z'), originalSlaTarget: new Date('2026-10-02T00:00:00Z'),
            slaStartedAt: new Date('2026-10-01T00:00:00Z'), firstResponseTarget: new Date('2026-10-01T01:00:00Z'),
            slaRemainingMinutes: 60, firstResponseRemainingMinutes: 10,
            isOverdue: true, isFirstResponseBreached: true, slaWarningSent: true,
            userId: 'req-1', siteId: 's-1', handlingTeam: 'OPS_SUPPORT',
            messages: [], participants: [], user: { id: 'req-1' },
        };
        const slaConfigRepo = { findOne: jest.fn() };
        const ticketRepo = { findOne: jest.fn().mockResolvedValue(hwTicket), manager: { query: jest.fn().mockResolvedValue([]) }, save: jest.fn() };
        const service = new TicketQueryService(ticketRepo as any, slaConfigRepo as any, {} as any);

        const result = await service.findOne('t-hw', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(slaConfigRepo.findOne).not.toHaveBeenCalled();
        expect(result.isNonSla).toBe(true);
        expect(result.slaTarget).toBeNull();
        expect(result.originalSlaTarget).toBeNull();
        expect(result.slaStartedAt).toBeNull();
        expect(result.firstResponseTarget).toBeNull();
        expect(result.slaRemainingMinutes).toBeNull();
        expect(result.firstResponseRemainingMinutes).toBeNull();
        expect(result.isOverdue).toBe(false);
        expect(result.isFirstResponseBreached).toBe(false);
        expect(result.slaWarningSent).toBe(false);
    });
});

describe('TicketQueryService.findOne deleted messages', () => {
    it('never returns the text or files of a deleted message', async () => {
        const ticket = {
            id: 't-1', priority: 'HIGH', createdAt: new Date(), slaTarget: new Date(), userId: 'req-1', siteId: 's-1',
            handlingTeam: 'OPS_SUPPORT', participants: [], user: { id: 'req-1' },
            messages: [{ id: 'm1', isInternal: false, content: 'rahasia', senderId: 'req-1', attachments: ['/uploads/tickets/t-1/x.png'],
                deletedAt: new Date(), deletedById: 'req-1' }],
        };
        const service = new TicketQueryService({ findOne: jest.fn().mockResolvedValue(ticket), manager: { query: jest.fn().mockResolvedValue([]) } } as any, { findOne: jest.fn() } as any, {} as any);

        const result = await service.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(JSON.stringify(result.messages)).not.toContain('rahasia');
        expect(JSON.stringify(result.messages)).not.toContain('x.png');
        expect(result.messages[0]).toMatchObject({ id: 'm1', isDeleted: true });
    });
});

describe('TicketQueryService.findOne reply links and pins', () => {
    it('quotes a deleted original as deleted and loads who pinned what', async () => {
        const ticket = {
            id: 't-1', priority: 'HIGH', createdAt: new Date(), slaTarget: new Date(), userId: 'req-1', siteId: 's-1',
            handlingTeam: 'OPS_SUPPORT', participants: [], user: { id: 'req-1' },
            messages: [
                { id: 'a', content: 'kode akses 4471', senderId: 'req-1', sender: { fullName: 'Ani' }, deletedAt: new Date(), deletedById: 'req-1' },
                { id: 'b', content: '\u21a9 Ani: kode akses 4471\n\nnoted', senderId: 'ag-1', replyToId: 'a', isInternal: false },
            ],
        };
        const ticketRepo = { findOne: jest.fn().mockResolvedValue(ticket), manager: { query: jest.fn().mockResolvedValue([]) } };
        const service = new TicketQueryService(ticketRepo as any, { findOne: jest.fn() } as any, {} as any);

        const result = await service.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(JSON.stringify(result.messages)).not.toContain('4471');
        expect(result.messages[1].replyTo).toMatchObject({ id: 'a', isDeleted: true });
        expect(ticketRepo.findOne.mock.calls[0][0].relations).toContain('messages.pinnedBy');
        expect(ticketRepo.findOne.mock.calls[0][0].relations).toEqual(
            expect.arrayContaining(['messages.reactions', 'messages.reactions.user']));
    });
});

describe('TicketQueryService.findOne mentions', () => {
    it('names the people each message mentions, for the chips', async () => {
        const ticket = {
            id: 't-1', priority: 'HIGH', createdAt: new Date(), slaTarget: new Date(), userId: 'req-1', siteId: 's-1',
            handlingTeam: 'OPS_SUPPORT', participants: [], user: { id: 'req-1' },
            messages: [{ id: 'a', content: '@Andi cek', senderId: 'req-1', mentionedUserIds: ['ag-1'] }],
        };
        const manager = { query: jest.fn().mockResolvedValue([]), find: jest.fn().mockResolvedValue([{ id: 'ag-1', fullName: 'Andi' }]) };
        const service = new TicketQueryService({ findOne: jest.fn().mockResolvedValue(ticket), manager } as any, { findOne: jest.fn() } as any, {} as any);

        const result = await service.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });

        expect(result.messages[0].mentions).toEqual([{ id: 'ag-1', fullName: 'Andi' }]);
    });
});

describe('TicketQueryService queue stats', () => {
    let service: any;
    let qb: any;

    beforeEach(() => {
        const terminals: Record<string, unknown> = { getRawOne: { total: '9', open: '2', waitingVendor: '1', critical: '3', priority_HIGH: '4', priority_LOW: '5' } };
        qb = new Proxy({} as any, {
            get(target, prop: string) {
                if (prop in terminals) return jest.fn().mockResolvedValue(terminals[prop]);
                target[prop] ??= jest.fn(() => qb);
                return target[prop];
            },
        });
        service = new TicketQueryService({ createQueryBuilder: jest.fn(() => qb) } as any, {} as any, {} as any);
    });

    it('counts a developer queue with its team filter and parses every count', async () => {
        const stats = await service.getQueueStats('oracle', 'dev-1', UserRole.AGENT_ORACLE, null);

        expect(qb.where).toHaveBeenCalledWith(ORACLE_ONLY, ORACLE_FILTER_PARAMS);
        expect(stats).toEqual({ total: 9, open: 2, inProgress: 0, waitingVendor: 1, resolved: 0, overdue: 0, critical: 3, byPriority: { CRITICAL: 0, HIGH: 4, MEDIUM: 0, LOW: 5 } });
    });

    it('keeps the IT Support queue on OPS_SUPPORT and out of Request Center categories', async () => {
        await service.getQueueStats('it-support', 'agent-1', UserRole.AGENT, 'site-1');

        expect(qb.andWhere).toHaveBeenCalledWith(OPS_SUPPORT_ONLY, OPS_SUPPORT_PARAMS);
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.category NOT IN (:...requestCenterCategories)', {
            requestCenterCategories: ['ICT_BUDGET', 'LOST_ITEM', 'ACCESS_REQUEST'],
        });
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.siteId = :userSiteId', { userSiteId: 'site-1' });
    });

    it('counts the all-teams queue over every team, by site, outside Request Center', async () => {
        await service.getQueueStats('all', 'mgr-1', UserRole.MANAGER, null, { siteIds: ['site-1'] });

        expect(qb.andWhere).not.toHaveBeenCalledWith(OPS_SUPPORT_ONLY, OPS_SUPPORT_PARAMS);
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.siteId IN (:...siteIds)', { siteIds: ['site-1'] });
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.category NOT IN (:...requestCenterCategories)', {
            requestCenterCategories: ['ICT_BUDGET', 'LOST_ITEM', 'ACCESS_REQUEST'],
        });
    });

    it('counts nothing on the all-teams queue for a role that may not span teams', async () => {
        await service.getQueueStats('all', 'agent-1', UserRole.AGENT, 'site-1');

        expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
    });

    it('counts legacy rows without a team as IT Support when narrowing by team', async () => {
        await service.getQueueStats('all', 'mgr-1', UserRole.MANAGER, null, { handlingTeam: 'OPS_SUPPORT' });

        expect(qb.andWhere).toHaveBeenCalledWith('(ticket.handlingTeam = :reportTeam OR ticket.handlingTeam IS NULL)', { reportTeam: 'OPS_SUPPORT' });
    });

    it('scopes "Tugas Saya" counts to the caller', async () => {
        await service.getQueueStats('web-dev', 'dev-1', UserRole.AGENT_WEB_DEV, null, { assignedToMe: true });

        expect(qb.andWhere).toHaveBeenCalledWith('ticket.assignedToId = :assigneeId', { assigneeId: 'dev-1' });
    });

    it('filters developer queue lists by status list and overdue on the server', async () => {
        qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
        await service.findAllPaginatedMobileDev('dev-1', UserRole.AGENT_MOBILE_DEV, null, { status: 'RESOLVED,CLOSED', overdue: true });

        expect(qb.andWhere).toHaveBeenCalledWith('ticket.status IN (:...statuses)', { statuses: ['RESOLVED', 'CLOSED'] });
        expect(qb.andWhere).toHaveBeenCalledWith(OVERDUE_SQL);
    });

    it('computes canUnpin for each message in findOne without exposing pinnedById', async () => {
        const ticket = {
            id: 't-1',
            priority: 'HIGH',
            createdAt: new Date(),
            slaTarget: new Date(),
            userId: 'req-1',
            assignedToId: 'ag-1',
            siteId: 's-1',
            handlingTeam: 'OPS_SUPPORT',
            participants: [],
            user: { id: 'req-1' },
            messages: [
                {
                    id: 'm-1',
                    content: 'pinned by requester',
                    senderId: 'req-1',
                    isInternal: false,
                    pinnedAt: new Date(),
                    pinnedById: 'req-1',
                },
                {
                    id: 'm-2',
                    content: 'pinned by agent',
                    senderId: 'ag-1',
                    isInternal: false,
                    pinnedAt: new Date(),
                    pinnedById: 'ag-1',
                },
            ],
        };
        const repo = { findOne: jest.fn().mockResolvedValue(ticket), manager: { query: jest.fn().mockResolvedValue([]), find: jest.fn() } };
        const q = new TicketQueryService(repo as any, { findOne: jest.fn() } as any, {} as any);

        const reqView = await q.findOne('t-1', { id: 'req-1', role: UserRole.USER, siteId: 's-1' });
        expect(reqView.messages[0].canUnpin).toBe(true);
        expect(reqView.messages[1].canUnpin).toBe(false);
        expect(reqView.messages[0]).not.toHaveProperty('pinnedById');
    });

    it('searches each word through the ticket alias only, so it never depends on the reserved "user" join alias', async () => {
        const words: string[][] = [];
        const qb: any = new Proxy({}, {
            get(_t, prop: string) {
                if (prop === 'getManyAndCount') return jest.fn().mockResolvedValue([[], 0]);
                if (prop === 'andWhere') {
                    return jest.fn((condition: unknown) => {
                        if (condition instanceof Brackets) {
                            const parts: string[] = [];
                            const inner: any = { where: (sql: string) => (parts.push(sql), inner), orWhere: (sql: string) => (parts.push(sql), inner) };
                            condition.whereFactory(inner);
                            words.push(parts);
                        }
                        return qb;
                    });
                }
                return jest.fn(() => qb);
            },
        });
        const repo = { createQueryBuilder: jest.fn(() => qb), manager: { query: jest.fn().mockResolvedValue([]) } };
        const q = new TicketQueryService(repo as any, {} as any, {} as any);

        await q.findAllPaginated('u1', UserRole.ADMIN, null, { search: 'Ani' });
        await q.findAllPaginated('u1', UserRole.ADMIN, null, { search: 'Budi Santoso' });
        await q.findAllPaginatedOracle('u1', UserRole.AGENT_ORACLE, null, { search: 'Ani' });
        await q.findAllPaginatedOracle('u1', UserRole.AGENT_ORACLE, null, { search: 'Budi Santoso' });

        expect(words).toHaveLength(6); // one condition per word
        for (const parts of words) {
            const sql = parts.join(' ');
            expect(sql).toContain('ts_req."fullName"');
            expect(sql).toContain('ts_req."employeeId"');
            expect(sql).not.toMatch(/\buser\./);
        }
    });
});

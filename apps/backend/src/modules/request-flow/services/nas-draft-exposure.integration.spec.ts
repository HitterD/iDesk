import { DataSource } from 'typeorm';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { ManagerDashboardService } from '../../manager/manager-dashboard.service';
import { ManagerReportsService } from '../../manager/manager-reports.service';
import { AgentPerformanceReport } from '../../reports/generators/agent-performance.report';
import { TicketVolumeReport } from '../../reports/generators/ticket-volume.report';
import { ReportsService } from '../../reports/reports.service';
import { Site } from '../../sites/entities/site.entity';
import { Ticket, TicketPriority, TicketStatus } from '../../ticketing/entities/ticket.entity';
import { SlaConfig } from '../../ticketing/entities/sla-config.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { TicketParticipant } from '../../ticketing/entities/ticket-participant.entity';
import { TicketChatPushListener } from '../../ticketing/listeners/ticket-chat-push.listener';
import { TicketNotificationListener } from '../../ticketing/listeners/ticket-notification.listener';
import { TicketMergeService } from '../../ticketing/services/ticket-merge.service';
import { TicketParticipantService } from '../../ticketing/services/ticket-participant.service';
import { TicketUpdateService } from '../../ticketing/services/ticket-update.service';
import { TvBoardService } from '../../tv-board/tv-board.service';
import { User } from '../../users/entities/user.entity';
import { flowServices, openSchema, seedNas, seedPeople, socketServer, stub, type Actor, type People } from './nas-handover.testing';
import { RequestDetailsEditService } from './request-details-edit.service';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;

integration('NAS draft exposure and bulk cancel (Postgres)', () => {
    let ds: DataSource;
    let close: () => Promise<void>;
    let who: People;
    let net: ReturnType<typeof socketServer>;
    const audit = stub({ logAsync: jest.fn(), log: jest.fn() });

    beforeAll(async () => {
        ({ ds, close } = await openSchema('nas_exposure'));
        who = await seedPeople(ds);
    }, 60_000);
    afterAll(async () => { await close?.(); });
    beforeEach(() => { net = socketServer(ds); });

    const ticketOf = (id: string) => ds.getRepository(Ticket).findOneByOrFail({ id });
    const eformOf = (id: string) => ds.getRepository(EFormRequest).findOneByOrFail({ id });

    describe('merge', () => {
        const merge = (primary: string, secondary: string, actor: Actor) => new TicketMergeService(
            ds.getRepository(Ticket), ds.getRepository(TicketMessage), ds.getRepository(User), ds, net.gateway, audit,
        ).mergeTickets(primary, [secondary], actor.userId);

        it.each([['manager', 403], ['ict', 409]] as const)('a draft is neither primary nor secondary for the %s (%i)', async (name, status) => {
            const draft = await seedNas(ds, who);
            const plain = await seedNas(ds, who, { withoutFlow: true });
            await expect(merge(draft.ticketId, plain.ticketId, who[name])).rejects.toMatchObject({ status });
            await expect(merge(plain.ticketId, draft.ticketId, who[name])).rejects.toMatchObject({ status });
            expect((await ticketOf(plain.ticketId)).status).toBe(TicketStatus.TODO);
            expect((await ticketOf(draft.ticketId)).status).toBe(TicketStatus.IN_PROGRESS);
        });
    });

    describe('participants and chat notices', () => {
        const participants = () => new TicketParticipantService(
            ds.getRepository(Ticket), ds.getRepository(TicketParticipant), ds.getRepository(TicketMessage), ds.getRepository(User), ds, net.gateway, stub({ create: jest.fn() }),
        );
        const invite = (ticketId: string, target: Actor) => participants().addParticipants(ticketId, [target.userId], who.requester.userId, who.requester.role, who.requester.siteId);

        it('the requester cannot invite someone who may not read the draft, and can once it is submitted', async () => {
            const { ticketId, eformId } = await seedNas(ds, who);
            await expect(invite(ticketId, who.colleague)).rejects.toMatchObject({ status: 403 });
            await expect(invite(ticketId, who.manager)).rejects.toMatchObject({ status: 403 });
            expect(await ds.getRepository(TicketParticipant).countBy({ ticketId })).toBe(0);
            await expect(invite(ticketId, who.ict)).resolves.toHaveLength(1);
            await ds.getRepository(EFormRequest).update(eformId, { status: EFormStatus.PENDING_REVIEW, submittedAt: new Date() });
            await expect(invite(ticketId, who.colleague)).resolves.toHaveLength(2);
        });

        it.each([[true, []], [false, ['colleague']]] as const)('a participant from before (draft: %s) is told of chat messages: %j', async (isDraft, extra) => {
            const { ticketId } = await seedNas(ds, who, { submitted: !isDraft });
            await ds.getRepository(TicketParticipant).save({ ticketId, userId: who.colleague.userId, role: 'PARTICIPANT' } as Partial<TicketParticipant>);
            const told: string[] = [];
            const pushed: string[] = [];
            const event = {
                ticketId, ticketNumber: 'T-1', senderId: who.ict.userId, senderName: 'ict', senderRole: who.ict.role, ticketOwnerId: who.requester.userId,
                ticketCreatorId: null, ticketAssignedToId: null, mentionedUserIds: [who.colleague.userId], message: { id: 'm-1', content: 'folder rahasia', attachments: [] },
            };
            const notices = stub({ notifyTicketReply: async (id: string) => { told.push(id); }, notifyMention: async (id: string) => { told.push(id); }, markReadByTarget: async () => undefined });
            await new TicketNotificationListener(notices, stub({ emitActionItemsRefresh: jest.fn() }), stub({ send: async () => ({ success: true }) }), ds.getRepository(User), ds.getRepository(TicketParticipant))
                .handleTicketRepliedEvent(event as never);
            await new TicketChatPushListener(stub({ isAvailable: () => true, send: async (p: { recipient: string }) => { pushed.push(p.recipient); return { success: true }; } }), net.gateway, ds.getRepository(TicketParticipant), ds.getRepository(User))
                .onReplied({ ...event, mentionedUserIds: [] } as never);
            const expected = [who.requester.userId, ...extra.map((name) => who[name].userId)].sort();
            expect(told.sort()).toEqual(expected);
            expect(pushed.sort()).toEqual(expected);
        });
    });

    it('an edit that makes the request a draft again takes everyone it is closed to out of the chat room first', async () => {
        const { ticketId } = await seedNas(ds, who, { submitted: true });
        await ds.getRepository(TicketParticipant).save({ ticketId, userId: who.colleague.userId, role: 'PARTICIPANT' } as Partial<TicketParticipant>);
        const open = Object.fromEntries(await Promise.all((['requester', 'ict', 'manager', 'colleague'] as const).map(async (name) => {
            const socket = net.connect(who[name]);
            await expect(net.gateway.handleJoinTicket(socket as never, ticketId)).resolves.toMatchObject({ status: 'ok' });
            return [name, socket];
        })));
        const { reader, stepper, documents } = flowServices(ds, net.gateway);
        const notifier = stub({ tellDraftNeedsSignature: jest.fn(), refreshActionItems: jest.fn(), tellUser: jest.fn() });
        await new RequestDetailsEditService(ds, reader, stepper, documents, notifier, stub(), audit).editEform(who.ict as never, ticketId, {
            startDate: '2027-02-01', endDate: '2027-06-01', reason: 'salah folder',
            formData: { alasan: 'alasan baru', nasSelections: [{ nasId: 'n1', nasName: 'NAS', folderPath: '/gaji', accessLevel: 'READ_ONLY' }] },
        } as never);
        const received = (name: string) => JSON.stringify(open[name].got);
        expect(received('requester')).toContain('/gaji');
        expect(received('ict')).toContain('/gaji');
        expect(received('manager')).not.toContain('/gaji');
        expect(received('colleague')).not.toContain('/gaji');
        expect(open.manager.rooms.has(`ticket:${ticketId}`)).toBe(false);
        expect(open.colleague.rooms.has(`ticket:${ticketId}`)).toBe(false);
    });

    describe('public board, reports and the manager dashboard', () => {
        const cache = stub({ getOrSet: (_k: string, fn: () => unknown) => fn() });
        const repo = () => ds.getRepository(Ticket);

        it('the TV board shows no draft, also one that still carries its reason', async () => {
            const board = new TvBoardService(ds.getRepository(Site), repo(), ds.getRepository(SlaConfig), stub({ getSchedule: async () => ({ workDays: [1], startTime: 0, endTime: 1, timezone: 'Asia/Jakarta', holidays: [] }) }));
            const draft = await seedNas(ds, who, { description: 'audit gaji rahasia' });
            const waiting = await seedNas(ds, who);
            await repo().update(waiting.ticketId, { status: TicketStatus.WAITING_VENDOR });
            const sent = await seedNas(ds, who, { submitted: true });
            const data = await board.getBoardData(who.requester.siteId!);
            const shown = [...data.open, ...data.inProgress].map((c) => c.id);
            expect(shown).toContain(sent.ticketId);
            expect(shown).not.toContain(draft.ticketId);
            expect(JSON.stringify(data)).not.toContain('audit gaji rahasia');
            expect(data.waitingVendorCount).toBe(0);
        });

        it('a draft moves no number of a report or the dashboard; a submitted request does', async () => {
            const volume = new TicketVolumeReport(repo());
            const reports = new ReportsService(audit, repo(), ds.getRepository(User), stub(), volume, stub(), cache);
            const dashboard = new ManagerDashboardService(repo(), ds.getRepository(User), ds.getRepository(Site), cache);
            const manager = new ManagerReportsService(repo(), ds.getRepository(User), ds.getRepository(Site));
            const agents = new AgentPerformanceReport(ds.getRepository(User), repo());
            const range = { startDate: new Date(Date.now() - 86_400_000), endDate: new Date(Date.now() + 86_400_000) };
            const wib = new Date(Date.now() + 7 * 3_600_000);
            const numbers = async () => {
                const board = await dashboard.getDashboardStats({} as never);
                const report = await manager.generateReport({ startDate: range.startDate.toISOString(), endDate: range.endDate.toISOString(), period: 'CUSTOM' } as never, { role: who.manager.role, siteId: null });
                return {
                    monthly: (await reports.getMonthlyStats(wib.getUTCMonth() + 1, wib.getUTCFullYear())).totalTickets,
                    volume: (await volume.generate(range)).data.summary.totalCreated,
                    total: board.totalTickets, today: board.ticketsToday, open: board.openTickets.total, critical: board.criticalTickets,
                    site: board.siteStats.reduce((n, x) => n + x.totalTickets, 0), trend: board.trend.reduce((n, x) => n + x.created, 0),
                    recentCritical: board.recentCritical.length, agentOpen: board.topAgents.reduce((n, x) => n + x.openTickets, 0),
                    report: report.ticketStats!.total,
                    assigned: (await agents.generate(range)).data.reduce((n, x) => n + x.totalAssigned, 0),
                };
            };
            const critical = (id: string) => repo().update(id, { priority: TicketPriority.CRITICAL, assignedToId: who.ict.userId });
            const before = await numbers();
            await critical((await seedNas(ds, who)).ticketId);
            expect(await numbers()).toEqual(before);
            await critical((await seedNas(ds, who, { submitted: true })).ticketId);
            expect(await numbers()).toEqual(Object.fromEntries(Object.entries(before).map(([key, n]) => [key, n + 1])));
        });
    });

    describe('bulk cancel', () => {
        const bulk = (ids: string[], actor: Actor) => new TicketUpdateService(
            ds.getRepository(Ticket), ds.getRepository(TicketMessage), ds.getRepository(User), ds.getRepository(SlaConfig), net.gateway, stub(), stub(), stub({ onTicketChange: jest.fn() }),
            stub({ emit: jest.fn() }), stub(), audit, ds, stub({ recalculateAgentWorkload: jest.fn() }), stub(), stub(), stub(),
        ).bulkUpdate(ids, { status: TicketStatus.CANCELLED }, actor.userId);
        const pair = async (x: { ticketId: string; eformId: string }) => [(await ticketOf(x.ticketId)).status, (await eformOf(x.eformId)).status];

        it('leaves a draft whole when another request on its ticket still runs, and cancels the others', async () => {
            const blocked = await seedNas(ds, who);
            await ds.getRepository(HardwareRequest).save({
                requestNumber: `HR-${Date.now()}`.slice(0, 20), requesterId: who.requester.userId, siteId: who.requester.siteId, justification: 'x', status: RequestStatus.PROCUREMENT, sourceTicketId: blocked.ticketId,
            } as Partial<HardwareRequest>);
            const free = await seedNas(ds, who);
            await expect(bulk([blocked.ticketId, free.ticketId], who.ict)).resolves.toEqual({ updated: 1, failed: [blocked.ticketId] });
            expect(await pair(blocked)).toEqual([TicketStatus.IN_PROGRESS, EFormStatus.DRAFT]);
            expect(await pair(free)).toEqual([TicketStatus.CANCELLED, EFormStatus.CANCELLED]);
        });

        it('undoes only the ticket whose save fails', async () => {
            const broken = await seedNas(ds, who);
            const fine = await seedNas(ds, who);
            await ds.query(`CREATE FUNCTION refuse_one() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'ticket refused'; END $$ LANGUAGE plpgsql`);
            await ds.query(`CREATE TRIGGER refuse_one BEFORE UPDATE ON tickets FOR EACH ROW WHEN (OLD.id = '${broken.ticketId}') EXECUTE FUNCTION refuse_one()`);
            try {
                await expect(bulk([broken.ticketId, fine.ticketId], who.ict)).resolves.toEqual({ updated: 1, failed: [broken.ticketId] });
            } finally {
                await ds.query('DROP TRIGGER refuse_one ON tickets');
            }
            expect(await pair(broken)).toEqual([TicketStatus.IN_PROGRESS, EFormStatus.DRAFT]);
            expect(await pair(fine)).toEqual([TicketStatus.CANCELLED, EFormStatus.CANCELLED]);
        });
    });
});

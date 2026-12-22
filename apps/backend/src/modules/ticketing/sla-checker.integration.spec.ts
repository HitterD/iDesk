import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { SlaCheckerService } from './sla-checker.service';
import { SLA_FIRST_RESPONSE_LIVE_KEY } from './sla-first-response-live';
import { HandlingTeam, Ticket, TicketPriority, TicketSource, TicketStatus, TicketType } from './entities/ticket.entity';
import { TicketMessage } from './entities/ticket-message.entity';
import { TicketMessageReaction } from './entities/ticket-message-reaction.entity';
import { TicketParticipant } from './entities/ticket-participant.entity';
import { SlaAdjustment } from './entities/sla-adjustment.entity';
import { SystemSettings } from '../settings/entities/system-settings.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { Department } from '../users/entities/department.entity';
import { Site } from '../sites/entities/site.entity';
import { PermissionPreset } from '../permissions/entities/permission-preset.entity';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const HOUR = 60 * 60 * 1000;

/** The marking SQL against the real `tickets_status_enum` column, which a mocked repository cannot check. */
maybeDescribe('SlaCheckerService first response (integration, real Postgres)', () => {
    const schemaName = `test_sla_checker_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    let ds: DataSource;
    let tickets: Repository<Ticket>;
    let siteId: string;
    let userId: string;
    const mail = { send: jest.fn() };
    const notifications = { create: jest.fn() };
    const center = { findStaffAtSite: jest.fn() };

    /** A fresh instance, as after a (re)start of the backend. */
    const boot = async () => {
        const service = new SlaCheckerService(tickets, mail as never, notifications as never, center as never);
        await service.onApplicationBootstrap();
        return service;
    };

    const addTicket = async (ticketNumber: string, fields: Partial<Ticket>) => {
        const saved = await tickets.save(tickets.create({
            title: ticketNumber, description: '-', ticketNumber, siteId, userId, source: TicketSource.WEB, category: 'GENERAL',
            ticketType: TicketType.SERVICE, handlingTeam: HandlingTeam.ORACLE_DEV, priority: TicketPriority.HIGH, status: TicketStatus.TODO, ...fields,
        }));
        return saved.id;
    };

    const breached = async () => (await tickets.find({ where: { isFirstResponseBreached: true } })).map(t => t.ticketNumber).sort();
    const notifiedIds = () => notifications.create.mock.calls.map(([n]) => n.ticketId);
    const liveSince = (at: Date) => ds.getRepository(SystemSettings).save({ key: SLA_FIRST_RESPONSE_LIVE_KEY, value: { since: at.toISOString() } });

    beforeAll(async () => {
        const adminDs = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
        await adminDs.initialize();
        await adminDs.query(`CREATE SCHEMA "${schemaName}"`);
        await adminDs.destroy();
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema: schemaName, synchronize: true,
            extra: { options: `-c search_path=${schemaName},public` },
            entities: [Ticket, User, Department, Site, TicketMessage, TicketMessageReaction, TicketParticipant, SlaAdjustment, PermissionPreset, SystemSettings],
        });
        await ds.initialize();
        await ds.query(`CREATE TABLE "${schemaName}".request_flows ("id" uuid PRIMARY KEY, "ticketId" uuid)`);
        tickets = ds.getRepository(Ticket);
        const site = await ds.getRepository(Site).save({ code: 'SPJ', name: 'Sepanjang' } as Partial<Site>);
        const user = await ds.getRepository(User).save({ email: 'a@example.test', fullName: 'A', password: 'x', role: UserRole.USER } as Partial<User>);
        siteId = site.id;
        userId = user.id;
    }, 60_000);

    beforeEach(async () => {
        await ds.query(`TRUNCATE "${schemaName}".tickets, "${schemaName}".request_flows, "${schemaName}".system_settings CASCADE`);
        jest.resetAllMocks();
        mail.send.mockResolvedValue({ success: true });
        notifications.create.mockResolvedValue({});
        center.findStaffAtSite.mockResolvedValue([{ id: 'mgr-1', email: 'mgr@example.test' }]);
    });

    afterAll(async () => {
        if (ds?.isInitialized) {
            await ds.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
            await ds.destroy();
        }
    });

    it('marks only open, unanswered SLA tickets whose target passed, and notifies each once', async () => {
        const past = new Date(Date.now() - HOUR);
        await liveSince(new Date(Date.now() - 48 * HOUR));
        const todo = await addTicket('TODO-LATE', { firstResponseTarget: past });
        const progress = await addTicket('PROGRESS-LATE', { firstResponseTarget: past, status: TicketStatus.IN_PROGRESS });
        await addTicket('AHEAD', { firstResponseTarget: new Date(Date.now() + HOUR) });
        await addTicket('ANSWERED', { firstResponseTarget: past, firstResponseAt: new Date(Date.now() - 2 * HOUR) });
        for (const status of [TicketStatus.RESOLVED, TicketStatus.CLOSED, TicketStatus.CANCELLED, TicketStatus.WAITING_VENDOR]) {
            await addTicket(status, { firstResponseTarget: past, status });
        }
        await addTicket('HARDWARE', { firstResponseTarget: past, ticketType: TicketType.HARDWARE_REQUEST });
        await addTicket('EFORM', { firstResponseTarget: past, ticketType: TicketType.EFORM_REQUEST });
        const flow = await addTicket('FLOW', { firstResponseTarget: past });
        await ds.query(`INSERT INTO "${schemaName}".request_flows ("id", "ticketId") VALUES ($1, $2)`, [randomUUID(), flow]);

        const service = await boot();
        await service.checkSla();
        await service.checkSla();

        expect(await breached()).toEqual(['PROGRESS-LATE', 'TODO-LATE']);
        expect(notifiedIds().sort()).toEqual([todo, progress].sort());
        expect(mail.send).toHaveBeenCalledTimes(2);
    });

    it('marks the backlog from before go-live silently, then notifies breaches that happen after it', async () => {
        for (let i = 0; i < 25; i++) await addTicket(`OLD-${i}`, { firstResponseTarget: new Date(Date.now() - (i + 1) * HOUR) });
        const service = await boot();
        const fresh = await addTicket('FRESH', { firstResponseTarget: new Date(Date.now() + 200) });
        await service.checkSla();
        expect(await breached()).toHaveLength(25);
        expect(notifications.create).not.toHaveBeenCalled();
        expect(mail.send).not.toHaveBeenCalled();

        await new Promise(resolve => setTimeout(resolve, 250));
        await service.checkSla();
        expect(notifiedIds()).toEqual([fresh]);
        expect(mail.send).toHaveBeenCalledTimes(1);
    });

    it('keeps the first go-live moment across restarts, so a breach during downtime is still reported', async () => {
        await boot();
        const [{ value: first }] = await ds.getRepository(SystemSettings).findBy({ key: SLA_FIRST_RESPONSE_LIVE_KEY });
        await new Promise(resolve => setTimeout(resolve, 20));
        const id = await addTicket('DOWNTIME', { firstResponseTarget: new Date() });
        await new Promise(resolve => setTimeout(resolve, 20));
        const service = await boot();
        const rows = await ds.getRepository(SystemSettings).findBy({ key: SLA_FIRST_RESPONSE_LIVE_KEY });
        expect(rows.map(r => r.value)).toEqual([first]);
        await service.checkSla();
        expect(notifiedIds()).toEqual([id]);
    });

    it('stays silent for an old breach whose flag is cleared later (forwarded ticket)', async () => {
        const id = await addTicket('FORWARDED', { firstResponseTarget: new Date(Date.now() - 24 * HOUR) });
        const service = await boot();
        await service.checkSla();
        await tickets.update(id, { isFirstResponseBreached: false });
        await service.checkSla();
        expect(await breached()).toEqual(['FORWARDED']);
        expect(notifications.create).not.toHaveBeenCalled();
    });

    it('stays silent for a ticket that breached before go-live and was waiting for a vendor then', async () => {
        const target = new Date(Date.now() - 24 * HOUR);
        const id = await addTicket('VENDOR-LATE', { status: TicketStatus.WAITING_VENDOR, firstResponseTarget: target, firstResponseRemainingMinutes: 0 });
        await addTicket('VENDOR-AHEAD', { status: TicketStatus.WAITING_VENDOR, firstResponseTarget: target, firstResponseRemainingMinutes: 90 });
        const service = await boot();
        expect(await breached()).toEqual(['VENDOR-LATE']);
        // What SlaClockService.release does with nothing left: the target becomes "now".
        await tickets.update(id, { status: TicketStatus.IN_PROGRESS, firstResponseTarget: new Date(), firstResponseRemainingMinutes: null });
        await new Promise(resolve => setTimeout(resolve, 20));
        await service.checkSla();
        expect(notifications.create).not.toHaveBeenCalled();
    });
});

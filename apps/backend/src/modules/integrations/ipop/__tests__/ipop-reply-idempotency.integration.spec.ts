import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource, EntityManager } from 'typeorm';
import { Site } from '../../../sites/entities/site.entity';
import { Ticket, TicketStatus } from '../../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../../ticketing/entities/ticket-message.entity';
import { createTestSlaClock } from '../../../ticketing/services/sla-clock.testing';
import { TicketMessagingService } from '../../../ticketing/services/ticket-messaging.service';
import { User } from '../../../users/entities/user.entity';
import { UserRole } from '../../../users/enums/user-role.enum';
import { IpopTicketService } from '../ipop-ticket.service';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const NIK = '00000024';
const OTHER_NIK = '00000025';
const LOCK_WAIT_MS = 5_000;

integration('iPop reply with clientRequestId (Postgres)', () => {
    const schema = `ipop_reply_${randomUUID().replace(/-/g, '')}`;
    let ds: DataSource;
    let site: Site;
    let requester: User;
    let other: User;

    beforeAll(async () => {
        ds = await new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema,
            extra: { options: `-c search_path=${schema},public` }, // for the raw SQL in the reply path
            entities: [join(__dirname, '../../..', '**', '*.entity.ts').replace(/\\/g, '/')],
        }).initialize();
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.synchronize();
        // Not declared on the entity: same statement as migration CreatePrivateTicketNotes1794050000000.
        await ds.query(`CREATE UNIQUE INDEX "IDX_ticket_message_request" ON "${schema}"."ticket_messages"
            ("ticketId", "senderId", "clientRequestId") WHERE "clientRequestId" IS NOT NULL`);
        site = await ds.getRepository(Site).save({ code: 'TEST', name: 'Synthetic site' });
        const users = ds.getRepository(User);
        requester = await users.save({ email: 'one@example.test', fullName: 'Synthetic one', employeeId: NIK, role: UserRole.USER, siteId: site.id });
        other = await users.save({ email: 'two@example.test', fullName: 'Synthetic two', employeeId: OTHER_NIK, role: UserRole.USER, siteId: site.id });
    }, 60_000);

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.destroy();
    });

    /** `other` filed the ticket for `requester`, so both may reply to it. */
    const newTicket = () => ds.getRepository(Ticket).save({
        ticketNumber: randomUUID().slice(0, 12), title: 'Synthetic', description: 'Synthetic', siteId: site.id,
        userId: requester.id, createdById: other.id, externalSource: 'IPOP', externalRef: randomUUID(),
    } as Partial<Ticket>);

    function build(dataSource: Pick<DataSource, 'transaction'> = ds) {
        const gateway = {
            notifyNewMessage: jest.fn(), emitToTicketAudience: jest.fn(), notifyReadState: jest.fn(),
            notifyStatusChange: jest.fn(), notifyTicketUpdate: jest.fn(),
            server: { to: jest.fn(() => ({ emit: jest.fn() })) },
        };
        const events = { emit: jest.fn() };
        const messaging = new TicketMessagingService(
            ds.getRepository(Ticket), ds.getRepository(TicketMessage), ds.getRepository(User), {} as never,
            dataSource as DataSource, gateway as never, events as never, createTestSlaClock(),
        );
        const service = new IpopTicketService(
            ds.getRepository(Ticket), ds.getRepository(User), ds.getRepository(TicketMessage),
            {} as never, {} as never, {} as never, messaging, {} as never,
        );
        // Notifications and webhooks both hang off this one event.
        const replied = () => events.emit.mock.calls.filter(([name]) => name === 'ticket.replied').length;
        return { service, gateway, replied };
    }

    const countMessages = (ticketId: string) => ds.getRepository(TicketMessage).countBy({ ticketId });

    it('keeps storing every reply of a client that sends no id', async () => {
        const ticket = await newTicket();
        const { service, replied } = build();
        const first = await service.reply(ticket.id, { nik: NIK, content: 'halo' });
        const second = await service.reply(ticket.id, { nik: NIK, content: 'halo' });
        expect(second.id).not.toBe(first.id);
        expect(await countMessages(ticket.id)).toBe(2);
        expect(replied()).toBe(2);
    });

    it('answers a retry with the first message, without side effects, even once the ticket is closed', async () => {
        const ticket = await newTicket();
        const { service, gateway, replied } = build();
        const clientRequestId = randomUUID();
        const first = await service.reply(ticket.id, { nik: NIK, content: 'halo', clientRequestId });
        expect(await service.reply(ticket.id, { nik: NIK, content: 'halo', clientRequestId: clientRequestId.toUpperCase() })).toEqual(first);
        await ds.getRepository(Ticket).update(ticket.id, { status: TicketStatus.CLOSED });
        expect(await service.reply(ticket.id, { nik: NIK, content: 'halo', clientRequestId })).toEqual(first);
        await expect(service.reply(ticket.id, { nik: NIK, content: 'baru', clientRequestId: randomUUID() })).rejects.toThrow('ditutup');
        expect(await countMessages(ticket.id)).toBe(1);
        expect(replied()).toBe(1);
        expect(gateway.notifyNewMessage).toHaveBeenCalledTimes(1);
    });

    it('stores one message when the retry arrives before the first send has committed', async () => {
        const ticket = await newTicket();
        let firstInserted!: () => void;
        let release!: () => void;
        let retryPid!: (pid: number) => void;
        const inserted = new Promise<void>((resolve) => { firstInserted = resolve; });
        const released = new Promise<void>((resolve) => { release = resolve; });
        const contender = new Promise<number>((resolve) => { retryPid = resolve; });
        let calls = 0;
        const { service, gateway, replied } = build({
            transaction: (callback: (manager: EntityManager) => Promise<unknown>) => ds.transaction(async (manager) => {
                calls += 1;
                if (calls === 1) {
                    const result = await callback(manager);
                    firstInserted();
                    await released; // the message is inserted, not committed
                    return result;
                }
                if (calls === 2) retryPid((await manager.query('SELECT pg_backend_pid() AS pid'))[0].pid);
                return callback(manager);
            }),
        } as never);
        const body = { nik: NIK, content: 'halo', clientRequestId: randomUUID() };

        const first = service.reply(ticket.id, body);
        await Promise.race([inserted, first]); // a failing first send fails the test instead of hanging it
        const retry = service.reply(ticket.id, body);
        const settled = Promise.allSettled([first, retry]);
        try {
            // Wait for the real lock on the unique index, not a guess about timing.
            const pid = await contender;
            let blocked = false;
            for (const deadline = Date.now() + LOCK_WAIT_MS; !blocked && Date.now() < deadline;) {
                [{ blocked }] = await ds.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid]);
                if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
            }
            expect(blocked).toBe(true);
        } finally {
            release();
            await settled;
        }

        expect(await retry).toEqual(await first);
        expect(await countMessages(ticket.id)).toBe(1);
        expect(replied()).toBe(1);
        expect(gateway.notifyNewMessage).toHaveBeenCalledTimes(1);
    }, 15_000);

    it('keeps the same id from another person or on another ticket a separate message', async () => {
        const [ticket, otherTicket] = [await newTicket(), await newTicket()];
        const { service, replied } = build();
        const clientRequestId = randomUUID();
        const answers = [
            await service.reply(ticket.id, { nik: NIK, content: 'satu', clientRequestId }),
            await service.reply(ticket.id, { nik: OTHER_NIK, content: 'dua', clientRequestId }),
            await service.reply(otherTicket.id, { nik: NIK, content: 'tiga', clientRequestId }),
        ];
        expect(new Set(answers.map((a) => a.id)).size).toBe(3);
        const stored = await ds.getRepository(TicketMessage).findBy(answers.map(({ id }) => ({ id })));
        expect(answers.map(({ id }) => stored.find((m) => m.id === id))).toEqual([
            expect.objectContaining({ content: 'satu', senderId: requester.id, ticketId: ticket.id }),
            expect.objectContaining({ content: 'dua', senderId: other.id, ticketId: ticket.id }),
            expect.objectContaining({ content: 'tiga', senderId: requester.id, ticketId: otherTicket.id }),
        ]);
        expect(replied()).toBe(3);
    });
});

import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { MailDispatchService } from '../../../shared/mail/mail-dispatch.service';
import { TicketWorkflowListener } from '../../automation/listeners/ticket-workflow.listener';
import { WebhookOutbox } from '../../integrations/ipop/entities/webhook-outbox.entity';
import { IpopTicketEventsListener } from '../../integrations/ipop/ipop-ticket-events.listener';
import { IpopWebhookService } from '../../integrations/ipop/ipop-webhook.service';
import { Notification } from '../../notifications/entities/notification.entity';
import { NotificationService } from '../../notifications/notification.service';
import { SlaConfig } from '../../ticketing/entities/sla-config.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { TicketParticipant } from '../../ticketing/entities/ticket-participant.entity';
import { TicketNotificationListener } from '../../ticketing/listeners/ticket-notification.listener';
import { TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { User } from '../../users/entities/user.entity';
import { AgentDailyWorkload } from '../../workload/entities/agent-daily-workload.entity';
import { PriorityWeight } from '../../workload/entities/priority-weight.entity';
import { WorkloadService } from '../../workload/workload.service';
import { NasDraftService } from './nas-draft.service';
import { flowServices, openSchema, seedNas, seedPeople, SIGNATURE, socketServer, stub, type People } from './nas-handover.testing';
import { NasSubmitJobService } from './nas-submit-job.service';
import { RequestFlowNotifier } from './request-flow-notifier';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
type Mail = { to: string; subject: string };

/**
 * What follows a submitted draft, with the real listeners registered by Nest (which swallows what they throw). Only
 * the outside world is replaced: the SMTP transport, the notification centre and the partner's view of a ticket.
 */
integration('NAS submit effects with the real listeners (Postgres)', () => {
    let ds: DataSource;
    let close: () => Promise<void>;
    let who: People;
    let app: TestingModule;
    let mails: Mail[];
    let centre: string[];
    let rules: number;
    let autoAssign: boolean;
    /** Makes the next matching mail fail the way the transport reports it: a result, not an exception. */
    let smtpDown: (mail: Mail) => boolean;
    let centreDown: boolean;
    let rulesDown: boolean;
    let beforeWebhook: () => Promise<void>;
    let env: ReturnType<typeof build>;

    beforeAll(async () => {
        ({ ds, close } = await openSchema('nas_effects'));
        who = await seedPeople(ds);
    }, 60_000);
    afterAll(async () => { await close?.(); });

    beforeEach(async () => {
        Object.assign(process.env, { FRONTEND_URL: process.env.FRONTEND_URL ?? 'http://localhost' });
        [mails, centre, rules, autoAssign, centreDown, rulesDown] = [[], [], 0, false, false, false];
        smtpDown = () => false;
        beforeWebhook = async () => undefined;
        const repo = <T extends object>(entity: new () => T) => ds.getRepository(entity);
        const { gateway } = socketServer(ds);
        const mail = new MailDispatchService(stub({
            send: async ({ to, subject }: Mail) => {
                if (smtpDown({ to, subject })) return { success: false, error: 'SMTP down' };
                mails.push({ to, subject });
                return { success: true };
            },
        }));
        const center = stub({
            findStaffAtSite: async () => ds.getRepository(User).findBy({ id: who.ict.userId }),
            emitActionItemsRefresh: () => undefined,
            send: async (n: { id: string; userId: string; title: string }) => {
                if (centreDown) throw new Error('centre down');
                centre.push(n.title);
                await ds.getRepository(Notification).save({ id: n.id, userId: n.userId, title: n.title, message: 'x', type: 'TICKET_UPDATED', category: 'CATEGORY_TICKET' } as never).catch(() => undefined);
            },
        });
        const notices = new NotificationService(repo(Notification), gateway, stub({ sendNotification: async () => undefined }));
        const webhooks = new IpopWebhookService(repo(WebhookOutbox), stub({ get: () => 'http://127.0.0.1:1' }));
        // On the instance: the listener binds `enqueue` when it is created.
        const enqueue = webhooks.enqueue.bind(webhooks);
        webhooks.enqueue = async (...args) => { await beforeWebhook(); return enqueue(...args); };
        const partner = stub({ loadTicket: (id: string) => repo(Ticket).findOne({ where: { id }, relations: ['user', 'assignedTo'] }).then((t) => t && { ...t, externalSource: 'IPOP' }), toView: (t: Ticket) => ({ ticketId: t.id, status: t.status, assignee: t.assignedTo ? { name: t.assignedTo.fullName } : null }) });
        app = await Test.createTestingModule({
            imports: [EventEmitterModule.forRoot()],
            providers: [
                { provide: TicketNotificationListener, useFactory: () => new TicketNotificationListener(notices, center, mail, repo(User), repo(TicketParticipant)) },
                { provide: IpopTicketEventsListener, useFactory: () => new IpopTicketEventsListener(partner, webhooks, repo(WebhookOutbox), repo(User)) },
                { provide: TicketWorkflowListener, useFactory: () => new TicketWorkflowListener(stub({ trigger: async () => { if (rulesDown) throw new Error('rules down'); rules += 1; } })) },
            ],
        }).compile();
        await app.init();
        env = build(app.get(EventEmitter2), gateway, center, mail);
        await ds.query('DELETE FROM nas_submit_jobs');
    });
    afterEach(async () => { jest.restoreAllMocks(); await app.close(); });

    function build(emitter: EventEmitter2, gateway: ReturnType<typeof socketServer>['gateway'], center: never, mail: MailDispatchService) {
        const repo = <T extends object>(entity: new () => T) => ds.getRepository(entity);
        const { audit, reader, documents, stepper } = flowServices(ds, gateway);
        const policy = stub({ toAssignable: (t: unknown) => t, resolvePolicy: async () => ({ module: null, autoAssignEnabled: autoAssign, userIds: [who.ict.userId], roles: [] }) });
        const workloads = repo(AgentDailyWorkload);
        const workload = new WorkloadService(audit, repo(PriorityWeight), workloads, repo(Ticket), repo(User), emitter, policy);
        const tickets = new TicketCreateService(repo(Ticket), repo(TicketMessage), repo(User), repo(SlaConfig), gateway, stub(), stub(), emitter, workload, audit, stub(), stub());
        const jobs = () => new NasSubmitJobService(ds, reader, tickets, new RequestFlowNotifier(center, mail, repo(User)));
        const mine = jobs();
        return { jobs: mine, other: jobs(), workload, drafts: new NasDraftService(ds, reader, documents, stepper, mine) };
    }

    async function submitDraft(over: { assigned?: boolean } = {}) {
        const { ticketId } = await seedNas(ds, who);
        if (over.assigned) await ds.getRepository(Ticket).update(ticketId, { assignedToId: who.ict.userId });
        await env.drafts.submit(who.requester, ticketId, { termsAccepted: true, documentVersion: 1, signatureData: SIGNATURE } as never);
        return ticketId;
    }
    const job = async () => (await ds.query('SELECT * FROM nas_submit_jobs'))[0];
    const due = () => ds.query(`UPDATE nas_submit_jobs SET "nextAttemptAt" = now() - interval '1 second' WHERE "completedAt" IS NULL`);
    const retry = async () => { await due(); await env.jobs.recover(); };
    const mailsTo = (actor: { fullName: string }) => mails.filter((m) => m.to === `${actor.fullName}@example.test`).map((m) => m.subject.split(':')[0].split('#')[0].split(' - ')[0].trim());
    const outbox = (ticketId: string) => ds.getRepository(WebhookOutbox).find({ where: { ticketId }, order: { createdAt: 'ASC' } }).then((rows) => rows.map((r) => r.event));
    const teamNotices = (ticketId: string) => ds.getRepository(Notification).countBy({ ticketId, type: 'TICKET_CREATED' as never });

    /** After any failure and the retry: everything happened, once. */
    async function expectRoutedOnce(ticketId: string) {
        expect((await job()).completedAt).not.toBeNull();
        expect(mailsTo(who.requester)).toEqual(['Tiket']);
        expect(mailsTo(who.ict)).toEqual(['Tiket Baru']);
        expect(await teamNotices(ticketId)).toBe(1);
        expect(await outbox(ticketId)).toEqual(['ticket.created']);
        expect(rules).toBe(1);
        await retry();
        expect(mails).toHaveLength(2);
    }

    it('without a failure every effect happens once', async () => {
        await expectRoutedOnce(await submitDraft());
    });

    it.each<[string, () => void, () => void]>([
        ['the requester mail is refused', () => { smtpDown = (m) => m.to.startsWith('requester'); }, () => { smtpDown = () => false; }],
        ['the team mail is refused', () => { smtpDown = (m) => m.to.startsWith('ict'); }, () => { smtpDown = () => false; }],
        ['the webhook cannot be stored', () => { beforeWebhook = async () => { throw new Error('outbox down'); }; }, () => { beforeWebhook = async () => undefined; }],
        ['the team notice cannot be stored', () => { jest.spyOn(NotificationService.prototype, 'notifyNewTicketToAdmins').mockRejectedValue(new Error('db down')); }, () => { jest.restoreAllMocks(); }],
        ['the automation rules cannot be read', () => { rulesDown = true; }, () => { rulesDown = false; }],
    ])('%s: the effect stays open and is finished by a retry, the rest is not repeated', async (_label, fail, heal) => {
        fail();
        const ticketId = await submitDraft();
        expect((await job()).completedAt).toBeNull();
        expect((await job()).lastError).toBeTruthy();
        heal();
        await retry();
        await expectRoutedOnce(ticketId);
    });

    it.each(['centre', 'mail'] as const)('the notice to the PIC the draft had already is retried when the %s fails', async (part) => {
        if (part === 'centre') centreDown = true;
        else smtpDown = (m) => m.subject.startsWith('Pengajuan');
        await submitDraft({ assigned: true });
        expect((await job()).completedAt).toBeNull();
        centreDown = false;
        smtpDown = () => false;
        await retry();
        await retry();
        expect((await job()).completedAt).not.toBeNull();
        expect(centre).toEqual(['Pengajuan Synology NAS dikirim pemohon']);
        expect(mailsTo(who.ict)).toEqual(['Pengajuan Synology NAS dikirim pemohon']);
    });

    it.each(['workload', 'mail to the PIC'] as const)('auto-assign that stops after the PIC is stored (%s) is completed by the retry', async (part) => {
        autoAssign = true;
        await ds.getRepository(AgentDailyWorkload).clear();
        const broken = part === 'workload' ? [
            jest.spyOn(env.workload, 'incrementAgentWorkload').mockRejectedValue(new Error('workload down')),
            jest.spyOn(env.workload, 'recalculateAgentWorkload').mockRejectedValue(new Error('workload down')),
        ] : [];
        if (part !== 'workload') smtpDown = (m) => m.subject.startsWith('[Auto]');
        const ticketId = await submitDraft();
        expect((await ds.getRepository(Ticket).findOneByOrFail({ id: ticketId })).assignedToId).toBe(who.ict.userId);
        expect((await job()).completedAt).toBeNull();
        broken.forEach((spy) => spy.mockRestore());
        smtpDown = () => false;
        await retry();
        await retry();
        expect((await job()).completedAt).not.toBeNull();
        const [load] = await ds.getRepository(AgentDailyWorkload).findBy({ agentId: who.ict.userId });
        const mine = await ds.getRepository(Ticket).countBy({ assignedToId: who.ict.userId });
        expect(load.activeTickets).toBe(mine);
        expect(mailsTo(who.ict)).toEqual(['[Auto] Ticket Assigned']);
        expect(mailsTo(who.requester)).toEqual(['Tiket', 'Ticket Assigned']);
        expect(await teamNotices(ticketId)).toBe(0);
        expect(await outbox(ticketId)).toEqual(['ticket.created', 'ticket.assigned']);
    });

    it('a slow effect keeps its lease: another server does not run it again', async () => {
        Object.assign(env.jobs, { leaseSeconds: 1 });
        let calls = 0;
        beforeWebhook = async () => {
            calls += 1;
            if (calls > 1) return;
            // As if the lease taken at the claim were about to run out.
            await ds.query(`UPDATE nas_submit_jobs SET "nextAttemptAt" = now() + interval '1 second'`);
            await new Promise((resolve) => setTimeout(resolve, 2_500));
        };
        const submitting = submitDraft();
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        await env.other.recover();
        const ticketId = await submitting;
        expect(calls).toBe(1);
        expect(mailsTo(who.ict)).toEqual(['Tiket Baru']);
        expect(await teamNotices(ticketId)).toBe(1);
        expect((await job()).completedAt).not.toBeNull();
    });

    it('gives up after a fixed number of attempts, says so, and can be started again by hand', async () => {
        smtpDown = (m) => m.to.startsWith('requester');
        const ticketId = await submitDraft();
        for (let i = 0; i < 20; i += 1) await retry();
        const dead = await job();
        expect(dead).toMatchObject({ completedAt: null, attempts: 12 });
        expect(dead.lastError).toMatch(/^GIVEN_UP/);
        smtpDown = () => false;
        await ds.query(`UPDATE nas_submit_jobs SET attempts = 0, "nextAttemptAt" = now(), "lastError" = NULL`);
        await env.jobs.recover();
        await expectRoutedOnce(ticketId);
    });

    it('a job whose process died on every attempt is reported as given up too', async () => {
        smtpDown = () => true;
        await submitDraft();
        await ds.query(`UPDATE nas_submit_jobs SET attempts = 12, "lastError" = NULL, "nextAttemptAt" = now() - interval '1 second'`);
        await env.jobs.recover();
        expect((await job()).lastError).toMatch(/^GIVEN_UP/);
    });

    it('waiting for a new signature costs no attempt', async () => {
        smtpDown = () => true;
        const ticketId = await submitDraft();
        const { attempts } = await job();
        await ds.query(`UPDATE eform_requests SET status = 'DRAFT' WHERE "sourceTicketId" = $1`, [ticketId]);
        for (let i = 0; i < 3; i += 1) await retry();
        expect((await job()).attempts).toBe(attempts);
    });
});

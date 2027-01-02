import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { EFormRequestService } from '../../eform-request/eform-request.service';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { Article } from '../../knowledge-base/entities/article.entity';
import { fetchActionItemData } from '../../notifications/action-center-items.helper';
import { SavedSearch } from '../../search/entities/saved-search.entity';
import { SearchService } from '../../search/search.service';
import { Site } from '../../sites/entities/site.entity';
import { SlaConfig } from '../../ticketing/entities/sla-config.entity';
import { Ticket, TicketStatus } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { TicketLinkedRequestService } from '../../ticketing/services/ticket-linked-request.service';
import { TicketQueryService } from '../../ticketing/services/ticket-query.service';
import { TicketUpdateService } from '../../ticketing/services/ticket-update.service';
import { unsubmittedDraftSql } from '../../ticketing/utils/draft-visibility.util';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { NasDraftService } from './nas-draft.service';
import { NasSubmitJobService } from './nas-submit-job.service';
import { RequestDetailsEditService } from './request-details-edit.service';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowQueryService } from './request-flow-query.service';
import { RequestFlowReader } from './request-flow-reader';
import { RequestFlowReviewService } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { RequestFlowService } from './request-flow.service';

jest.mock('../pdf/final-pdf-store', () => ({
    storeFinalPdf: jest.fn(async () => 'final.pdf'), readFinalPdf: jest.fn(async () => Buffer.from('%PDF-final')),
    storeSealedPdf: jest.fn(), readSealedPdf: jest.fn(),
}));

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SECRET = 'audit gaji rahasia';
type Actor = { userId: string; role: UserRole; siteId: string | null; fullName: string };

/** The handover of a Synology NAS draft with the real services on a real Postgres (full schema, dropped afterwards). */
integration('NAS draft handover (Postgres)', () => {
    const schema = `nas_draft_${randomUUID().replace(/-/g, '')}`;
    let ds: DataSource;
    let who: Record<'requester' | 'ops' | 'admin' | 'ict' | 'manager' | 'otherOps' | 'participant', Actor>;
    let emitter: EventEmitter2;
    let events: string[];
    let autoAssign: jest.Mock;
    let notifier: Record<string, jest.Mock>;
    let pdf: { generatePdf: jest.Mock };
    let s: ReturnType<typeof build>;

    beforeAll(async () => {
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema, extra: { options: `-c search_path=${schema},public` },
            entities: [join(__dirname, '../../..', '**', '*.entity.ts').replace(/\\/g, '/')],
        });
        await ds.initialize();
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.synchronize();
        const [a, b] = await ds.getRepository(Site).save([{ code: 'AAA', name: 'Site A' }, { code: 'BBB', name: 'Site B' }]);
        const person = async (name: string, role: UserRole, siteId: string): Promise<Actor> => {
            const user = await ds.getRepository(User).save({ email: `${name}@example.test`, fullName: name, role, siteId } as Partial<User>);
            return { userId: user.id, role, siteId, fullName: name };
        };
        who = {
            requester: await person('requester', UserRole.USER, a.id),
            ops: await person('ops', UserRole.AGENT_OPERATIONAL_SUPPORT, b.id),
            admin: await person('admin', UserRole.ADMIN, b.id),
            ict: await person('ict', UserRole.AGENT, a.id),
            manager: await person('manager', UserRole.MANAGER, a.id),
            otherOps: await person('otherops', UserRole.AGENT_OPERATIONAL_SUPPORT, b.id),
            participant: await person('participant', UserRole.USER, a.id),
        };
    }, 60_000);

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.destroy();
    });

    beforeEach(() => {
        events = [];
        emitter = new EventEmitter2();
        emitter.on('ticket.created', () => { events.push('created'); });
        emitter.on('ticket.created.routed', () => { events.push('routed'); });
        autoAssign = jest.fn(async (id: string) => {
            events.push('assign');
            await ds.getRepository(Ticket).update(id, { assignedToId: who.ict.userId });
            return ds.getRepository(Ticket).findOneOrFail({ where: { id }, relations: ['assignedTo'] });
        });
        notifier = Object.fromEntries(['tellNasDraftReady', 'tellIctOnNasSubmitted', 'tellRequester', 'tellUser', 'askApprover', 'refreshActionItems', 'tellCreatedOnBehalf', 'tellDraftNeedsSignature']
            .map((name) => [name, jest.fn(async () => undefined)]));
        pdf = { generatePdf: jest.fn(async () => Buffer.from('%PDF-1.4')) };
        s = build();
    });

    function build() {
        const any = (over: object = {}) => over as never;
        const repo = <T extends object>(entity: new () => T) => ds.getRepository(entity);
        const gateway = new Proxy({}, { get: () => jest.fn() }) as never;
        const audit = any({ logAsync: jest.fn(), log: jest.fn() });
        const workload = any({ autoAssignDeferred: autoAssign, recalculateAgentWorkload: jest.fn() });
        const cache = any({ getOrSet: (_k: string, fn: () => unknown) => fn(), onTicketChange: jest.fn() });
        const sites = any({ handlingSiteId: async (id: string | null) => id });
        const reader = new RequestFlowReader(ds);
        const documents = new RequestDocumentService(ds, reader, pdf as never, repo(EFormRequest), any(), audit);
        const linked = new TicketLinkedRequestService(ds, any(), any({ clear: jest.fn() }), gateway, workload, any(), any());
        const stepper = new RequestFlowStepper(any(), documents, linked, repo(User));
        const tickets = new TicketCreateService(repo(Ticket), repo(TicketMessage), repo(User), repo(SlaConfig), gateway, cache, cache, emitter, workload, audit, any(), sites);
        const eforms = new EFormRequestService(audit, repo(EFormRequest), repo(EFormApproval), repo(EFormSignature), repo(EFormCredential), any(), pdf as never, any(), emitter, repo(User), sites);
        const jobs = new NasSubmitJobService(ds, reader, tickets, notifier as never);
        return {
            reader, documents, jobs, tickets, eforms,
            flows: new RequestFlowService(tickets, any(), eforms, repo(User), undefined, notifier as never),
            drafts: new NasDraftService(ds, reader, documents, stepper, jobs),
            view: new RequestFlowQueryService(ds, reader),
            review: new RequestFlowReviewService(ds, reader, stepper, documents, notifier as never, any(), emitter, repo(User)),
            edit: new RequestDetailsEditService(ds, reader, stepper, documents, notifier as never, any(), audit),
            query: new TicketQueryService(repo(Ticket), repo(SlaConfig), cache),
            update: new TicketUpdateService(repo(Ticket), repo(TicketMessage), repo(User), repo(SlaConfig), gateway, any(), cache, cache, emitter, any(), audit, ds, workload, any(), any(), any()),
            search: new SearchService(repo(Ticket), repo(User), repo(Article), repo(HardwareRequest), repo(SavedSearch), cache),
        };
    }

    const nasDto = (alasan = SECRET, folderPath = '/qc') => ({
        formType: EFormType.SYNOLOGY_NAS, termsAccepted: true, startDate: '2027-02-01', endDate: '2027-06-01',
        formData: { alasan, nasSelections: [{ nasId: 'n1', nasName: 'NAS 1', folderPath, accessLevel: 'READ_ONLY' }] },
    });
    async function draft(creator: Actor = who.ops) {
        const { ticketId } = await s.flows.createEform(creator as never, { ...nasDto(), requesterId: who.requester.userId } as never);
        return { ticketId, eform: await eformOf(ticketId) };
    }
    async function selfFiled() {
        const { ticketId } = await s.flows.createEform(who.requester as never, { ...nasDto(), signatureData: SIG } as never);
        events.length = 0;
        return { ticketId, eform: await eformOf(ticketId) };
    }
    const eformOf = (ticketId: string) => ds.getRepository(EFormRequest).findOneByOrFail({ sourceTicketId: ticketId });
    const ticketOf = (id: string) => ds.getRepository(Ticket).findOneByOrFail({ id });
    const versionOf = async (ticketId: string) => (await s.reader.load(ticketId)).flow.documentVersion;
    const submit = async (ticketId: string) => s.drafts.submit(who.requester, ticketId, { termsAccepted: true, documentVersion: await versionOf(ticketId), signatureData: SIG } as never);
    const asViewer = (a: Actor) => ({ id: a.userId, role: a.role, siteId: a.siteId });
    const listed = async (a: Actor, ticketId: string) => (await s.query.findAll(a.userId, a.role, a.siteId)).some((t) => t.id === ticketId);
    const pageHas = async (a: Actor, ticketId: string, options: object = {}) =>
        (await s.query.findAllPaginated(a.userId, a.role, a.siteId, { limit: 100, ...options })).data.some((t) => t.id === ticketId);
    const found = async (a: Actor, ticketId: string) => (await s.search.search({ q: 'Synology', scope: ['tickets'], limit: 50 } as never, [], a)).tickets.some((t) => t.id === ticketId);
    const signatures = (eformRequestId: string) => ds.getRepository(EFormSignature).find({ where: { eformRequestId }, order: { signedAt: 'ASC' } });
    const nasTodo = async (ticketId: string) => (await fetchActionItemData(ds.manager, who.requester.userId, UserRole.USER, who.requester.siteId, new Date())).nasDrafts.some((d) => d.ticketId === ticketId);

    describe('1. draft visibility', () => {
        it.each(['manager', 'participant', 'otherOps'] as const)('keeps %s out of every read path', async (name) => {
            const { ticketId, eform } = await draft();
            const actor = who[name];
            if (name === 'participant') await ds.query(`INSERT INTO ticket_participants ("ticketId", "userId") VALUES ($1, $2)`, [ticketId, actor.userId]);
            await expect(s.view.view(actor, ticketId)).rejects.toMatchObject({ status: 403 });
            await expect(s.documents.renderPdf(actor, ticketId)).rejects.toMatchObject({ status: 403 });
            await expect(s.eforms.getDetails(actor, eform.id, actor.userId)).rejects.toMatchObject({ status: 403 });
            await expect(s.eforms.generatePdfFile(actor, eform.id, actor.userId)).rejects.toMatchObject({ status: 403 });
            await expect(s.query.findOne(ticketId, asViewer(actor))).rejects.toMatchObject({ status: 403 });
            await expect(s.query.assertCanView(ticketId, asViewer(actor))).rejects.toMatchObject({ status: 403 });
            expect(await listed(actor, ticketId)).toBe(false);
            expect(await pageHas(actor, ticketId, { allTeams: true })).toBe(false);
            expect(await found(actor, ticketId)).toBe(false);
        });

        it('leaves the draft out of the counts and the reports a MANAGER reads', async () => {
            const counts = async () => [
                (await s.query.getDashboardStats(who.manager.userId, UserRole.MANAGER, who.manager.siteId)).total,
                (await s.query.getQueueStats('it-support', who.manager.userId, UserRole.MANAGER, who.manager.siteId)).total,
                await ds.getRepository(Ticket).createQueryBuilder('ticket').where(`NOT ${unsubmittedDraftSql('ticket')}`).getCount(),
            ];
            const before = await counts();
            const { ticketId } = await draft();
            expect(await counts()).toEqual(before);
            await submit(ticketId);
            expect(await counts()).toEqual(before.map((n) => n + 1));
        });

        it.each([['requester', 'ops'], ['ops', 'ops'], ['admin', 'admin'], ['ict', 'ops']] as const)('lets the %s in (draft by %s)', async (name, creator) => {
            const { ticketId, eform } = await draft(who[creator]);
            const actor = who[name];
            await expect(s.view.view(actor, ticketId)).resolves.toMatchObject({ phase: 'draft', canCancel: true });
            await expect(s.documents.renderPdf(actor, ticketId)).resolves.toBeDefined();
            await expect(s.eforms.getDetails(actor, eform.id, actor.userId)).resolves.toMatchObject({ id: eform.id });
            await expect(s.query.findOne(ticketId, asViewer(actor))).resolves.toMatchObject({ id: ticketId });
            expect(await pageHas(actor, ticketId, name === 'ops' ? { createdByMe: true } : {})).toBe(true);
        });

        it('closes the draft to a creator who lost the delegation role', async () => {
            const { ticketId } = await draft();
            const demoted = { ...who.ops, role: UserRole.AGENT };
            await expect(s.view.view(demoted, ticketId)).rejects.toMatchObject({ status: 403 });
            await expect(s.query.findOne(ticketId, asViewer(demoted))).rejects.toMatchObject({ status: 403 });
            expect(await pageHas(demoted, ticketId, { createdByMe: true })).toBe(false);
        });

        it('keeps the reason out of the ticket until it is submitted, then opens it to the MANAGER as before', async () => {
            const { ticketId } = await draft();
            expect((await ticketOf(ticketId)).description).not.toContain(SECRET);
            await submit(ticketId);
            expect((await ticketOf(ticketId)).description).toBe(SECRET);
            await expect(s.view.view(who.manager, ticketId)).resolves.toMatchObject({ phase: 'review' });
            await expect(s.query.findOne(ticketId, asViewer(who.manager))).resolves.toBeDefined();
            expect(await listed(who.manager, ticketId)).toBe(true);
        });
    });

    describe('2. effects after submit', () => {
        /** The process dies: nothing after the commit runs. */
        const dieAfterCommit = () => jest.spyOn(s.jobs, 'run').mockImplementation(async () => undefined);
        const leaseOver = () => ds.query(`UPDATE nas_submit_jobs SET "nextAttemptAt" = now() - interval '1 second' WHERE "completedAt" IS NULL`);
        afterEach(async () => { await ds.query('DELETE FROM nas_submit_jobs'); });

        it('runs each effect once on a normal submit', async () => {
            const { ticketId } = await draft();
            expect(events).toEqual([]);
            await submit(ticketId);
            await leaseOver();
            await s.jobs.recover();
            expect(events).toEqual(['created', 'assign', 'routed']);
        });

        it('recovers everything when the process dies right after the commit', async () => {
            const { ticketId } = await draft();
            const death = dieAfterCommit();
            await submit(ticketId);
            expect(events).toEqual([]);
            death.mockRestore();
            await s.jobs.recover();
            await s.jobs.recover();
            expect(events).toEqual(['created', 'assign', 'routed']);
        });

        it('goes on after the effect that failed, without repeating the finished ones', async () => {
            const { ticketId } = await draft();
            const assign = autoAssign.getMockImplementation()!;
            autoAssign.mockRejectedValueOnce(new Error('connection lost'));
            await expect(submit(ticketId)).resolves.toMatchObject({ status: EFormStatus.PENDING_REVIEW });
            expect(events).toEqual(['created']);
            autoAssign.mockImplementation(assign);
            await s.jobs.recover();
            expect(events).toEqual(['created']); // not due yet
            await leaseOver();
            await s.jobs.recover();
            await s.jobs.recover();
            expect(events).toEqual(['created', 'assign', 'routed']);
        });

        it('two servers recovering at once run each effect once', async () => {
            const { ticketId } = await draft();
            const death = dieAfterCommit();
            await submit(ticketId);
            death.mockRestore();
            const other = build();
            await Promise.all([s.jobs.recover(), other.jobs.recover(), s.jobs.recover(), other.jobs.recover()]);
            expect(events).toEqual(['created', 'assign', 'routed']);
        });

        it('stores no job when the submit rolls back', async () => {
            const { ticketId } = await draft();
            jest.spyOn(s.documents, 'bump').mockRejectedValueOnce(new Error('disk full'));
            await expect(submit(ticketId)).rejects.toThrow('disk full');
            expect(await ds.query('SELECT * FROM nas_submit_jobs')).toHaveLength(0);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.DRAFT);
        });
    });

    describe('3. cancelling a draft', () => {
        const expectBothCancelled = async (ticketId: string) => {
            expect((await ticketOf(ticketId)).status).toBe(TicketStatus.CANCELLED);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.CANCELLED);
            expect(await nasTodo(ticketId)).toBe(false);
            await expect(submit(ticketId)).rejects.toMatchObject({ status: 409 });
        };

        it.each([['requester', 'ops'], ['ops', 'ops'], ['admin', 'admin'], ['ict', 'ops']] as const)('request-flow cancel by the %s', async (name, creator) => {
            const { ticketId } = await draft(who[creator]);
            expect(await nasTodo(ticketId)).toBe(true);
            await s.review.cancel(who[name], ticketId);
            await expectBothCancelled(ticketId);
        });

        it.each(['ops', 'admin', 'ict'] as const)('ticket status CANCELLED by the %s takes the e-form along', async (name) => {
            const { ticketId } = await draft(name === 'admin' ? who.admin : who.ops);
            await s.update.updateTicket(ticketId, { status: TicketStatus.CANCELLED }, who[name].userId);
            await expectBothCancelled(ticketId);
        });

        it.each(['requester', 'ops', 'ict'] as const)('PATCH cancel by the %s takes the e-form along', async (name) => {
            const { ticketId } = await draft();
            await s.update.cancelTicket(ticketId, who[name].userId, who[name].role, 'NOT_NEEDED' as never);
            await expectBothCancelled(ticketId);
        });

        it.each(['manager', 'otherOps'] as const)('%s gets 403 on every cancel path and nothing changes', async (name) => {
            const { ticketId } = await draft();
            const actor = who[name];
            await expect(s.review.cancel(actor, ticketId)).rejects.toMatchObject({ status: 403 });
            await expect(s.update.updateTicket(ticketId, { status: TicketStatus.CANCELLED }, actor.userId)).rejects.toMatchObject({ status: 403 });
            await expect(s.update.cancelTicket(ticketId, actor.userId, actor.role, 'NOT_NEEDED' as never)).rejects.toMatchObject({ status: 403 });
            expect((await ticketOf(ticketId)).status).toBe(TicketStatus.IN_PROGRESS);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.DRAFT);
        });

        it('bulk cancel: ICT takes the e-form along, a MANAGER changes nothing', async () => {
            const { ticketId } = await draft();
            await expect(s.update.bulkUpdate([ticketId], { status: TicketStatus.CANCELLED }, who.manager.userId)).resolves.toEqual({ updated: 0, failed: [ticketId] });
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.DRAFT);
            await expect(s.update.bulkUpdate([ticketId], { status: TicketStatus.CANCELLED }, who.ict.userId)).resolves.toMatchObject({ updated: 1, failed: [] });
            await expectBothCancelled(ticketId);
        });

        it('a draft withdrawn before it was submitted stays closed to the MANAGER', async () => {
            const { ticketId } = await draft();
            await s.review.cancel(who.requester, ticketId);
            await expect(s.view.view(who.manager, ticketId)).rejects.toMatchObject({ status: 403 });
            expect(await listed(who.manager, ticketId)).toBe(false);
            await expect(s.view.view(who.ict, ticketId)).resolves.toMatchObject({ phase: 'rejected' });
        });

        it('rolls the e-form back when the ticket cannot be saved', async () => {
            const { ticketId } = await draft();
            await ds.query(`CREATE FUNCTION "${schema}".refuse_cancel() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'ticket refused'; END $$ LANGUAGE plpgsql`);
            await ds.query(`CREATE TRIGGER refuse_cancel BEFORE UPDATE ON tickets FOR EACH ROW WHEN (NEW.status::text = 'CANCELLED') EXECUTE FUNCTION "${schema}".refuse_cancel()`);
            try {
                await expect(s.update.updateTicket(ticketId, { status: TicketStatus.CANCELLED }, who.ict.userId)).rejects.toThrow('ticket refused');
                await expect(s.update.cancelTicket(ticketId, who.ict.userId, who.ict.role, 'NOT_NEEDED' as never)).rejects.toThrow('ticket refused');
                await expect(s.review.cancel(who.ict, ticketId)).rejects.toThrow('ticket refused');
            } finally {
                await ds.query('DROP TRIGGER refuse_cancel ON tickets');
            }
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.DRAFT);
        });

        it('a submit and a cancel at the same time leave one consistent outcome', async () => {
            const { ticketId } = await draft();
            const results = await Promise.allSettled([submit(ticketId), s.update.updateTicket(ticketId, { status: TicketStatus.CANCELLED }, who.ict.userId)]);
            expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            const pair = [(await ticketOf(ticketId)).status, (await eformOf(ticketId)).status];
            expect([[TicketStatus.CANCELLED, EFormStatus.CANCELLED], [TicketStatus.IN_PROGRESS, EFormStatus.PENDING_REVIEW]]).toContainEqual(pair);
        });
    });

    describe('4. a change after the requester signed', () => {
        const edit = (actor: Actor, ticketId: string, alasan = SECRET, folderPath = '/finance') => {
            const { formType: _f, termsAccepted: _t, ...dto } = nasDto(alasan, folderPath);
            return s.edit.editEform(actor, ticketId, { ...dto, reason: 'Folder kurang tepat' } as never);
        };

        it.each(['handover', 'self-filed'] as const)('%s: ICT changes the access, the signature is void and the requester signs again', async (kind) => {
            const { ticketId, eform } = kind === 'handover' ? await draft() : await selfFiled();
            if (kind === 'handover') await submit(ticketId);
            const number = (await eformOf(ticketId)).documentNumber;
            events.length = 0;

            await edit(who.ict, ticketId);
            expect(await eformOf(ticketId)).toMatchObject({ status: EFormStatus.DRAFT, termsAccepted: false, documentNumber: number });
            expect((await signatures(eform.id)).map((x) => x.signerRole)).toEqual(['VOID_REQUESTER']);
            expect(await nasTodo(ticketId)).toBe(true);
            expect(notifier.tellDraftNeedsSignature).toHaveBeenCalledTimes(1);
            await expect(s.view.view(who.requester, ticketId)).resolves.toMatchObject({ phase: 'draft', eform: { canSubmitDraft: true } });
            // The document of the new content carries no signature given for the old content.
            await s.documents.renderPdf(who.requester, ticketId);
            const printed = pdf.generatePdf.mock.calls.at(-1)![0] as EFormRequest;
            expect(printed.signatures.filter((x) => x.signerRole === 'REQUESTER')).toEqual([]);

            await submit(ticketId);
            expect(await eformOf(ticketId)).toMatchObject({ status: EFormStatus.PENDING_REVIEW, termsAccepted: true, documentNumber: number });
            expect((await signatures(eform.id)).map((x) => x.signerRole)).toEqual(['VOID_REQUESTER', 'REQUESTER']);
            // The ticket was routed the first time; ICT only hears it is back.
            expect(events).toEqual([]);
            expect(notifier.tellIctOnNasSubmitted).toHaveBeenCalled();
        });

        it('takes a request already at ICT back to the requester, whatever its route', async () => {
            const { ticketId, eform } = await selfFiled();
            await s.review.review(who.ict, ticketId, { route: 'NONE' } as never);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.PENDING_ICT);
            await edit(who.ict, ticketId);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.DRAFT);
            expect((await signatures(eform.id)).map((x) => x.signerRole)).toEqual(['VOID_REQUESTER']);
        });

        it('keeps the signature when only the identity of the requester is corrected', async () => {
            const { ticketId, eform } = await selfFiled();
            const { formType: _f, termsAccepted: _t, ...dto } = nasDto();
            await s.edit.editEform(who.ict, ticketId, { ...dto, requesterJobTitle: 'Staf QC', reason: 'Jabatan salah' } as never);
            expect((await eformOf(ticketId)).status).toBe(EFormStatus.PENDING_REVIEW);
            expect((await signatures(eform.id)).map((x) => x.signerRole)).toEqual(['REQUESTER']);
        });

        it('reads the flow and the e-form of one moment when an edit commits in between', async () => {
            const { ticketId } = await selfFiled();
            const before = await versionOf(ticketId);
            const load = RequestFlowReader.prototype.load;
            jest.spyOn(s.reader, 'load').mockImplementationOnce(async function (this: RequestFlowReader, ...args) {
                const ctx = await load.apply(s.reader, args);
                await edit(who.ict, ticketId);
                return ctx;
            });
            await s.documents.renderPdf(who.requester, ticketId);
            const [printed, , stamp] = pdf.generatePdf.mock.calls.at(-1)! as [EFormRequest, unknown, { version: number }];
            expect(stamp.version).toBe(before);
            expect(JSON.stringify(printed.formData)).toContain('/qc');
            expect(printed.signatures.map((x) => x.signerRole)).toEqual(['REQUESTER']);
        });

        it('makes another writer of the e-form wait while a step holds the flow', async () => {
            const { ticketId, eform } = await selfFiled();
            await ds.transaction(async (manager) => {
                await s.reader.load(ticketId, manager, true);
                await expect(ds.transaction(async (other) => {
                    await other.query(`SET LOCAL lock_timeout = '200ms'`);
                    await other.update(EFormRequest, { id: eform.id }, { networkPurpose: 'x' });
                })).rejects.toThrow('lock timeout');
            });
        });
    });
});

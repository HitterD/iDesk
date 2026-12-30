import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import type { FulfillDto } from '../dto/fulfill.dto';
import type { FinalDocumentInput } from './final-document.service';
import type { FlowActor } from './request-flow-review.service';
import { RequestFulfillFlowService } from './request-fulfill-flow.service';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const V1 = 'a3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const V2 = 'b3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const SECRET = 'Fiktif#27';
const ICT: FlowActor = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA CONTOH' };
/** Within the 12 months a VPN may last. */
const END = localDateKey(new Date(Date.now() + 200 * 86_400_000), DEFAULT_TIMEZONE);

type Row = Record<string, unknown>;
const STORED = { encryptedUsername: 'encLama', encryptedPassword: 'encLama', passwordIv: 'pi', passwordAuthTag: 'pt' };

/** "Berikan akses" with a signed form: a small in-memory request, so the order of writes and checks is the real one. */
function world(over: { eform?: Row; flow?: Row; uploads?: Row[]; revisions?: Row[]; route?: string; credentials?: boolean } = {}) {
    const eform: Row = { id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, approvalMode: 'PAPER_UPLOAD', siteId: 'site-1', formData: { alasan: 'WFH', sampaiTanggal: END }, createdAt: new Date(), ...over.eform };
    const uploads: Row[] = over.uploads ?? [{ id: V1, version: 1, status: 'PENDING_REVIEW', signedEndDate: null }];
    const revisions = over.revisions ?? [];
    const flow: Row = { id: 'flow-1', documentVersion: 3, returnedReason: null, managerId: 'mgr-1', gmId: 'gm-1', route: over.route ?? 'MANAGER_GM', ...over.flow };
    const signedSteps: string[] = [];
    const manager = {
        create: jest.fn((_e: unknown, v: unknown) => v), save: jest.fn(async (_e: unknown, v: unknown) => v), delete: jest.fn(async () => undefined),
        exists: jest.fn(async (entity: unknown) => entity === EFormCredential && Boolean(over.credentials)),
        find: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? [...uploads].sort((a, b) => Number(b.version) - Number(a.version)) : entity === RequestDocumentRevision ? revisions : [])),
        findOne: jest.fn(async (entity: unknown, opts: { where: { id?: string } }) => (entity === EFormSignedUpload ? uploads.find((u) => u.id === opts.where.id) ?? null : entity === EFormCredential ? (over.credentials ? STORED : null) : { id: opts.where.id, fullName: opts.where.id === 'gm-1' ? 'BIMO' : 'WULAN' })),
        update: jest.fn(async (entity: unknown, where: { id?: unknown }, change: Row) => {
            if (entity === EFormRequest) Object.assign(eform, change);
            if (entity === EFormSignedUpload && typeof where.id === 'string') Object.assign(uploads.find((u) => u.id === where.id)!, change);
        }),
    };
    const context = () => {
        const step = eform.status === EFormStatus.PENDING_MANAGER ? 'MANAGER' : eform.status === EFormStatus.PENDING_GM ? 'GM' : null;
        return {
            flow, kind: 'EFORM', ticket: { id: TID, ticketNumber: '221226-TST-0001', siteId: 'site-1', status: TicketStatus.IN_PROGRESS },
            requesterId: 'req-1', requesterName: 'BUDI CONTOH', number: 'F/ICT/04/9999', hardware: null, eform: { ...eform }, signed: { manager: false, gm: false },
            phase: step ? 'approval' : 'other', step, approverId: step === 'MANAGER' ? 'mgr-1' : step === 'GM' ? 'gm-1' : null,
        };
    };
    const built: FinalDocumentInput[] = [];
    const finals = { build: jest.fn(async (_ctx: unknown, _version: number, input: FinalDocumentInput) => { built.push(input); return {}; }) };
    const documents = { bump: jest.fn(async (_f: string, _k: string, _l: string, _a: string, m: unknown, issue?: (c: unknown, v: number, m: unknown) => unknown) => { await issue?.(context(), 4, m); return 4; }) };
    const stepper = {
        sign: jest.fn(async (_m: unknown, ctx: { step: string }) => {
            signedSteps.push(ctx.step);
            eform.status = ctx.step === 'MANAGER' && flow.route === 'MANAGER_GM' ? EFormStatus.PENDING_GM : EFormStatus.PENDING_ICT;
        }),
        tellWithin: jest.fn(async (..._args: unknown[]) => async () => undefined),
    };
    const notifier = { tellRequester: jest.fn(async (..._args: unknown[]) => undefined) };
    const audit = { logAsync: jest.fn() };
    const credentials = { encrypt: jest.fn((v: string) => ({ ciphertext: `enc${v.length}`, iv: 'i', authTag: 't' })) };
    const service = new RequestFulfillFlowService(
        { transaction: (cb: (m: unknown) => unknown) => cb(manager), manager } as never, { load: async () => context() } as never,
        credentials as never, documents as never, stepper as never, notifier as never, audit as never, finals as never,
    );
    return { service, eform, uploads, manager, built, documents, stepper, notifier, audit, signedSteps };
}
const vpn = (over: Partial<FulfillDto> = {}): FulfillDto => ({
    mode: 'CREDENTIALS', server: '203.0.113.24', username: 'uji.vpn', password: SECRET, accessExpiresAt: END, signatureData: 'data:image/png;base64,AAAA', uploadId: V1, ...over,
}) as FulfillDto;

describe('RequestFulfillFlowService.fulfill with a signed form ("Berikan akses")', () => {
    it('makes the final document from the chosen form, resolves at once, and tells the requester', async () => {
        const w = world();
        await expect(w.service.fulfill(ICT, TID, vpn({ layout: 'TWO_PAGE', paperQr: '221226-TST-0001/v3', note: 'Login lewat portal' }))).resolves.toEqual({ status: EFormStatus.CONFIRMED, mode: 'CREDENTIALS' });
        expect(w.built).toEqual([expect.objectContaining({
            source: { uploadId: V1 }, layout: 'TWO_PAGE', paperQr: '221226-TST-0001/v3', accessEnd: END, grantedBy: 'RINA CONTOH',
            access: { server: '203.0.113.24', username: 'uji.vpn', password: SECRET, passwordKept: false },
        })]);
        expect(w.eform.status).toBe(EFormStatus.CONFIRMED);
        expect(w.uploads[0]).toMatchObject({ status: 'VALIDATED', signedEndDate: END });
        expect(w.stepper.tellWithin.mock.calls[0][2]).toMatchObject({ phase: 'FULFILLED', target: TicketStatus.RESOLVED, resolutionNote: 'Login lewat portal' });
        expect(w.notifier.tellRequester).toHaveBeenCalledTimes(1);
    });

    it('the password stays out of the audit, the chat, the document label and the notice', async () => {
        const w = world();
        await w.service.fulfill(ICT, TID, vpn());
        const told = [w.audit.logAsync, w.stepper.tellWithin, w.documents.bump, w.notifier.tellRequester].flatMap((fn) => (fn.mock.calls as unknown[][]).map((args) => args.filter((arg) => typeof arg !== 'function')));
        expect(JSON.stringify(told)).not.toContain(SECRET);
        expect(JSON.stringify(w.eform)).not.toContain(SECRET);
    });

    it.each([UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE])('is refused to %s, and to ICT of another site', async (role) => {
        const w = world();
        await expect(w.service.fulfill({ ...ICT, role }, TID, vpn())).rejects.toThrow('Hanya tim IT');
        await expect(w.service.fulfill({ ...ICT, siteId: 'site-2' }, TID, vpn())).rejects.toThrow();
        expect(w.manager.update).not.toHaveBeenCalled();
    });

    it.each([UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT])('is open to %s', async (role) => {
        await expect(world().service.fulfill({ ...ICT, role }, TID, vpn())).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
    });

    it('a longer end date than on the paper is refused before anything is written (Q21)', async () => {
        const w = world({ eform: { formData: { sampaiTanggal: '2090-06-30', dariTanggal: '2090-01-01' } } });
        await expect(w.service.fulfill(ICT, TID, vpn({ accessExpiresAt: '2090-07-01' }))).rejects.toThrow('melebihi form ber-TTD (30-06-2090)');
        expect(w.manager.update).not.toHaveBeenCalled();
        expect(w.manager.delete).not.toHaveBeenCalled();
        await expect(w.service.fulfill(ICT, TID, vpn({ accessExpiresAt: '2090-03-01' }))).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
        expect(w.uploads[0].signedEndDate).toBe('2090-06-30');
    });

    it('no end date at all counts as longer, and a VPN never goes without one', async () => {
        const web = world({ eform: { formType: EFormType.WEBSITE } });
        await expect(web.service.fulfill(ICT, TID, { mode: 'NO_CREDENTIALS', uploadId: V1, accessExpiresAt: '', signatureData: 'data:image/png;base64,AAAA' } as FulfillDto)).rejects.toThrow('melebihi');
        await expect(world().service.fulfill(ICT, TID, vpn({ accessExpiresAt: '' }))).rejects.toThrow('Isi tanggal selesai');
    });

    it('a form uploaded after an earlier grant asks for its own date, and keeps the answer on that version', async () => {
        const w = world({
            eform: { formData: { sampaiTanggal: '2090-06-30', dariTanggal: '2090-01-01', signedEndDate: END, fulfilledWithoutCredentials: false } },
            uploads: [{ id: V1, version: 1, status: 'VALIDATED', signedEndDate: END }, { id: V2, version: 2, status: 'PENDING_REVIEW', signedEndDate: null }],
        });
        await expect(w.service.fulfill(ICT, TID, vpn({ uploadId: V2, accessExpiresAt: '2090-06-30' }))).rejects.toThrow('belum diketahui');
        await expect(w.service.fulfill(ICT, TID, vpn({ uploadId: V2, accessExpiresAt: '2090-06-30', paperEndDate: '2090-03-31' }))).rejects.toThrow('melebihi form ber-TTD (31-03-2090)');
        await w.service.fulfill(ICT, TID, vpn({ uploadId: V2, accessExpiresAt: '2090-06-30', paperEndDate: '2090-09-30' }));
        expect(w.uploads.map((u) => u.signedEndDate)).toEqual([END, '2090-09-30']);
        expect(w.built.at(-1)).toMatchObject({ source: { uploadId: V2 }, statedPaperEnd: '2090-09-30' });
    });

    it('a form that no longer counts is refused before it could be marked valid', async () => {
        const w = world({ uploads: [{ id: V1, version: 1, status: 'STALE' }] });
        await expect(w.service.fulfill(ICT, TID, vpn())).rejects.toThrow('tidak berlaku lagi');
        expect(w.uploads[0].status).toBe('STALE');
        await expect(w.service.fulfill(ICT, TID, vpn({ uploadId: V2 }))).rejects.toThrow('tidak ditemukan');
    });

    it('other types need no note and no access data', async () => {
        const w = world({ eform: { formType: EFormType.WEBSITE } });
        await expect(w.service.fulfill(ICT, TID, { mode: 'NO_CREDENTIALS', uploadId: V1, accessExpiresAt: END, signatureData: 'data:image/png;base64,AAAA' } as FulfillDto)).resolves.toMatchObject({ mode: 'NO_CREDENTIALS' });
        expect(w.built[0].access).toBeNull();
    });

    it('fixing an access without access data on the screen keeps the credentials it had, with the new end date', async () => {
        const shorter = localDateKey(new Date(Date.now() + 100 * 86_400_000), DEFAULT_TIMEZONE);
        const give = async (credentials: boolean) => {
            const w = world({ credentials, eform: { formType: EFormType.NETWORK } });
            await w.service.fulfill(ICT, TID, { mode: 'NO_CREDENTIALS', uploadId: V1, accessExpiresAt: shorter, signatureData: 'data:image/png;base64,AAAA' } as FulfillDto);
            return w;
        };
        const kept = await give(true);
        expect(kept.manager.delete).not.toHaveBeenCalledWith(EFormCredential, expect.anything());
        expect(kept.manager.update).toHaveBeenCalledWith(EFormCredential, { eformRequestId: 'ef-1' }, { accessExpiresAt: new Date(`${shorter}T00:00:00+07:00`) });
        expect(kept.eform.formData).toMatchObject({ fulfilledWithoutCredentials: false });
        expect((await give(false)).eform.formData).toMatchObject({ fulfilledWithoutCredentials: true });
        const replaced = world({ credentials: true });
        await replaced.service.fulfill(ICT, TID, vpn());
        expect(replaced.manager.delete).toHaveBeenCalledWith(EFormCredential, { eformRequestId: 'ef-1' });
    });

    it('`accessExpiresAt: null` means no end date: it cannot slip past the signed one', async () => {
        const web = world({ eform: { formType: EFormType.WEBSITE } });
        await expect(web.service.fulfill(ICT, TID, { mode: 'NO_CREDENTIALS', uploadId: V1, accessExpiresAt: null as never, signatureData: 'data:image/png;base64,AAAA' } as FulfillDto)).rejects.toThrow('melebihi');
        expect(web.manager.update).not.toHaveBeenCalled();
    });

    it('a VPN beyond 12 months is refused, also when the paper says so and the date is left out', async () => {
        const start = localDateKey(new Date(), DEFAULT_TIMEZONE);
        const old = () => world({ eform: { formData: { dariTanggal: start, sampaiTanggal: '2099-12-31' } } });
        await expect(old().service.fulfill(ICT, TID, vpn({ accessExpiresAt: undefined }))).rejects.toThrow('Maksimal 12 bulan');
        await expect(old().service.fulfill(ICT, TID, vpn({ accessExpiresAt: '2099-12-31' }))).rejects.toThrow('Maksimal 12 bulan');
    });

    describe('an e-mail account (Q22)', () => {
        const mail = (over: Partial<FulfillDto> = {}) => ({ mode: 'CREDENTIALS', username: 'budi.contoh', password: SECRET, uploadId: V1, accessExpiresAt: '', signatureData: 'data:image/png;base64,AAAA', ...over }) as FulfillDto;
        const mailbox = (over: Parameters<typeof world>[0] = {}) => world({ ...over, eform: { formType: EFormType.EMAIL, formData: { sampaiTanggal: '' }, ...over.eform } });
        const stored = (w: ReturnType<typeof world>) => w.manager.save.mock.calls.find(([entity]) => entity === EFormCredential)?.[1] as Row | undefined;

        it('stores the username and first password encrypted, and hands neither to the document', async () => {
            const w = mailbox();
            await expect(w.service.fulfill(ICT, TID, mail())).resolves.toEqual({ status: EFormStatus.CONFIRMED, mode: 'CREDENTIALS' });
            expect(stored(w)).toMatchObject({ encryptedUsername: 'enc11', encryptedPassword: `enc${SECRET.length}`, passwordKept: false, vpnServer: '' });
            expect(w.built[0].access).toBeNull();
            expect(JSON.stringify(w.built)).not.toMatch(/Fiktif#27|budi\.contoh/);
        });

        it('the password stays out of the audit, the chat, the document label, the notice and the answers', async () => {
            const w = mailbox();
            await w.service.fulfill(ICT, TID, mail());
            const told = [w.audit.logAsync, w.stepper.tellWithin, w.documents.bump, w.notifier.tellRequester].flatMap((fn) => (fn.mock.calls as unknown[][]).map((args) => args.filter((arg) => typeof arg !== 'function')));
            expect(JSON.stringify([told, w.eform, stored(w)])).not.toContain(SECRET);
        });

        it('refuses a note with the password in it: the note is shown on the access card', async () => {
            const w = mailbox();
            const err = await w.service.fulfill(ICT, TID, mail({ note: `Login pakai ${SECRET} ya` })).catch((e: Error) => e) as Error;
            expect(err.message).toContain('tidak boleh memuat password');
            expect(err.message).not.toContain(SECRET);
            expect(w.manager.update).not.toHaveBeenCalled();
        });

        it('needs both, unless a correction keeps the stored password', async () => {
            const refused = 'Username dan Password awal email wajib diisi';
            await expect(mailbox().service.fulfill(ICT, TID, mail({ mode: 'NO_CREDENTIALS', username: undefined, password: undefined }))).rejects.toThrow(refused);
            await expect(mailbox().service.fulfill(ICT, TID, mail({ password: undefined, passwordKept: true }))).rejects.toThrow(refused);
            await expect(mailbox().service.fulfill(ICT, TID, mail({ username: ' ' }))).rejects.toThrow('wajib diisi');

            const fixed = mailbox({ credentials: true, eform: { formType: EFormType.EMAIL, formData: { sampaiTanggal: '', accessIssue: { note: 'Tidak bisa login', byName: 'Budi', at: 'x' } } } });
            await fixed.service.fulfill(ICT, TID, mail({ username: 'budi.baru', password: undefined, passwordKept: true }));
            expect(stored(fixed)).toMatchObject({ encryptedUsername: 'enc9', encryptedPassword: 'encLama', passwordIv: 'pi', passwordAuthTag: 'pt', passwordKept: true });
            expect(fixed.eform.formData).not.toHaveProperty('accessIssue');
        });

        it('needs them too when the request does not name the form and the newest one is taken', async () => {
            const w = mailbox();
            const bare = { mode: 'NO_CREDENTIALS', note: 'Akses sudah aktif di sistem', accessExpiresAt: '' } as FulfillDto;
            await expect(w.service.fulfill(ICT, TID, bare)).rejects.toThrow('Username dan Password awal email wajib diisi');
            expect(w.manager.update).not.toHaveBeenCalled();
            expect(w.eform.status).toBe(EFormStatus.PENDING_ICT);
            await expect(w.service.fulfill(ICT, TID, mail({ uploadId: undefined }))).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
        });

        it('a correction with a new password replaces the old one', async () => {
            const w = mailbox({ credentials: true });
            await w.service.fulfill(ICT, TID, mail());
            expect(w.manager.delete).toHaveBeenCalledWith(EFormCredential, { eformRequestId: 'ef-1' });
            expect(stored(w)).toMatchObject({ encryptedPassword: `enc${SECRET.length}`, passwordKept: false });
        });
    });

    it('needs ICT\'s signature', async () => {
        await expect(world().service.fulfill(ICT, TID, vpn({ signatureData: undefined }))).rejects.toThrow('Tanda tangan wajib diisi');
    });

    describe('older requests signed in the app', () => {
        it.each([[EFormStatus.PENDING_MANAGER, ['MANAGER', 'GM']], [EFormStatus.PENDING_GM, ['GM']]] as const)('%s: the open signatures are recorded from the form in the same transaction', async (status, steps) => {
            const w = world({ eform: { approvalMode: 'IN_APP', status } });
            await w.service.fulfill(ICT, TID, vpn());
            expect(w.signedSteps).toEqual(steps);
            expect(w.eform.status).toBe(EFormStatus.CONFIRMED);
            expect(String((w.stepper.tellWithin.mock.calls[0][2] as { text: string }).text)).toContain('GM (BIMO) dicatat dari form ber-TTD');
        });

        it('without a named form the approval still has to run its course', async () => {
            const w = world({ eform: { approvalMode: 'IN_APP', status: EFormStatus.PENDING_GM } });
            await expect(w.service.fulfill(ICT, TID, vpn({ uploadId: undefined }))).rejects.toThrow('tidak sedang menunggu');
            expect(w.signedSteps).toEqual([]);
        });

        it('signed entirely in the app, no paper: goes the way it always did', async () => {
            const w = world({ eform: { approvalMode: 'IN_APP' }, uploads: [] });
            await expect(w.service.fulfill(ICT, TID, vpn({ uploadId: undefined }))).resolves.toMatchObject({ status: EFormStatus.AWAITING_CONFIRMATION });
            expect(w.built).toEqual([]);
            expect(w.documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', 'TTD IT — akses diberikan', 'it-1', w.manager);
        });

        it('Synology NAS never asks for a paper', async () => {
            const w = world({ eform: { approvalMode: 'IN_APP', formType: EFormType.SYNOLOGY_NAS } });
            await expect(w.service.fulfill(ICT, TID, { mode: 'NO_CREDENTIALS', note: 'Folder ditambahkan', signatureData: 'data:image/png;base64,AAAA' } as FulfillDto)).resolves.toMatchObject({ status: EFormStatus.AWAITING_CONFIRMATION });
            expect(w.built).toEqual([]);
        });
    });

    it('a browser still on the previous version (no form named) gets the newest one, on two pages', async () => {
        const w = world();
        await w.service.fulfill(ICT, TID, { mode: 'CREDENTIALS', server: 's', username: 'u', password: SECRET, accessExpiresAt: END } as FulfillDto);
        expect(w.built[0]).toMatchObject({ source: { uploadId: V1 }, layout: 'AUTO', signature: null });
        expect(w.built[0].position).toBeUndefined();
    });
});

describe('a request on which nobody had to sign (GM and above)', () => {
    const FREE = { signerPolicy: 'OPTIONAL', managerId: null, gmId: null };
    const system = (over: Partial<FulfillDto> = {}) => vpn({ uploadId: undefined, systemForm: true, ...over });

    it('is granted on the system form: final, Resolved, and no word about a signed form', async () => {
        const w = world({ flow: FREE, route: 'NONE', uploads: [] });
        await expect(w.service.fulfill(ICT, TID, system())).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
        expect(w.built).toEqual([expect.objectContaining({ source: null, accessEnd: END })]);
        expect((w.documents.bump.mock.calls[0] as unknown[])[2]).toBe('Akses diberikan — RINA CONTOH');
        expect(w.stepper.tellWithin.mock.calls[0][2]).toMatchObject({ target: TicketStatus.RESOLVED, text: 'Akses diberikan oleh RINA CONTOH' });
    });

    it('needs ICT\'s signature and an end date no later than asked', async () => {
        const w = world({ flow: FREE, uploads: [], eform: { formData: { dariTanggal: '2090-01-01', sampaiTanggal: '2090-06-30' } } });
        await expect(w.service.fulfill(ICT, TID, system({ signatureData: undefined, accessExpiresAt: '2090-06-30' }))).rejects.toThrow('Tanda tangan wajib diisi');
        await expect(w.service.fulfill(ICT, TID, system({ accessExpiresAt: '2090-07-01' }))).rejects.toThrow('melebihi yang diminta pemohon (30-06-2090)');
        expect(w.manager.update).not.toHaveBeenCalled();
    });

    it('other forms need no note, and e-mail still needs its first login', async () => {
        const body = { mode: 'NO_CREDENTIALS', systemForm: true, accessExpiresAt: END, signatureData: 'data:image/png;base64,AAAA' } as FulfillDto;
        await expect(world({ flow: FREE, uploads: [], eform: { formType: EFormType.WEBSITE } }).service.fulfill(ICT, TID, body)).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
        await expect(world({ flow: FREE, uploads: [], eform: { formType: EFormType.EMAIL } }).service.fulfill(ICT, TID, body)).rejects.toThrow();
    });

    it('uses the form the requester uploaded anyway, unless ICT picks the system form', async () => {
        const w = world({ flow: FREE });
        await w.service.fulfill(ICT, TID, vpn({ uploadId: undefined }));
        expect(w.built[0].source).toEqual({ uploadId: V1 });
        const chosen = world({ flow: FREE });
        await chosen.service.fulfill(ICT, TID, system());
        expect(chosen.built[0].source).toBeNull();
    });

    it.each([
        ['a standard request', { signerPolicy: 'STANDARD', managerId: 'mgr-1', gmId: 'gm-1' }],
        ['the GM alone', { signerPolicy: 'GM_ONLY', managerId: null, gmId: 'gm-1' }],
        ['a request from before the rule', { signerPolicy: null, managerId: null, gmId: null }],
    ])('%s is never finished with the system form', async (_who, flow) => {
        const w = world({ flow });
        await expect(w.service.fulfill(ICT, TID, system())).rejects.toThrow('Belum ada form ber-TTD');
        await expect(world({ flow, uploads: [] }).service.fulfill(ICT, TID, vpn({ uploadId: undefined }))).rejects.toThrow('Belum ada form ber-TTD');
        expect(w.manager.update).not.toHaveBeenCalled();
    });
});

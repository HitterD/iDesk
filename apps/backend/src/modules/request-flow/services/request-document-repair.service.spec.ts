import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { BACKFILL_LABEL } from '../domain/grant-revision';
import type { RepairDocumentDto } from '../dto/repair-document.dto';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import type { FinalDocumentInput } from './final-document.service';
import { RequestDocumentRepairService } from './request-document-repair.service';
import type { FlowActor } from './request-flow-review.service';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const V1 = 'a3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const V2 = 'b3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const SECRET = 'Fiktif#27';
const REASON = 'IP Server salah ketik';
const ICT: FlowActor = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA CONTOH' };
const dayFromNow = (days: number) => localDateKey(new Date(Date.now() + days * 86_400_000), DEFAULT_TIMEZONE);
const START = dayFromNow(-30);
const END = dayFromNow(200);
const GRANTED_AT = new Date(Date.now() - 20 * 86_400_000);

type Row = Record<string, unknown>;

/** A finished request in memory, so the order of the checks and writes is the real one. */
function world(over: { eform?: Row; flow?: Row; ticketStatus?: TicketStatus; credential?: Row | null; uploads?: Row[]; revisions?: Row[] } = {}) {
    const eform: Row = {
        id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.CONFIRMED, approvalMode: 'PAPER_UPLOAD', siteId: 'site-1', createdAt: new Date(), resolvedAt: GRANTED_AT,
        formData: { alasan: 'WFH', dariTanggal: START, sampaiTanggal: END, signedEndDate: END, fulfilledWithoutCredentials: false }, ...over.eform,
    };
    const credential: Row | null = over.credential === undefined
        ? { id: 'cr-1', encryptedPassword: 'enc-lama', passwordIv: 'iv', passwordAuthTag: 'tag', notes: 'Lewat portal', provisionedById: 'it-0', passwordKept: false } : over.credential;
    const uploads: Row[] = over.uploads ?? [
        { id: V1, version: 1, status: 'VALIDATED', signedEndDate: END, files: [] }, { id: V2, version: 2, status: 'PENDING_REVIEW', signedEndDate: null, files: [] },
    ];
    const revisions = over.revisions ?? [{ version: 6, label: 'Form valid & akses diberikan — BAGAS', createdAt: GRANTED_AT }];
    const calls: string[] = [];
    const manager = {
        create: jest.fn((_e: unknown, v: unknown) => v),
        save: jest.fn(async (entity: { name: string }, v: unknown) => { calls.push(`save ${entity.name}`); return v; }),
        delete: jest.fn(async () => undefined),
        find: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? [...uploads].sort((a, b) => Number(b.version) - Number(a.version)) : entity === RequestDocumentRevision ? revisions : [])),
        findOne: jest.fn(async (entity: unknown, opts: { where: { id?: string } }) => (entity === EFormSignedUpload ? uploads.find((u) => u.id === opts.where.id) ?? null : entity === EFormCredential ? credential : null)),
        update: jest.fn(async (entity: { name: string }, where: { id?: unknown; status?: string }, change: Row) => {
            calls.push(`update ${entity.name}`);
            if ((entity as unknown) === EFormRequest) Object.assign(eform, change);
            if ((entity as unknown) === EFormCredential) Object.assign(credential!, change);
            if ((entity as unknown) !== EFormSignedUpload) return;
            if (typeof where.id === 'string') Object.assign(uploads.find((u) => u.id === where.id)!, change);
            else for (const u of uploads.filter((row) => row.status === where.status && row.id !== (where.id as { value?: string } | undefined)?.value)) Object.assign(u, change);
        }),
    };
    const context = () => ({
        flow: { id: 'flow-1', documentVersion: 6, ...over.flow }, kind: 'EFORM', ticket: { id: TID, ticketNumber: '221226-TST-0001', siteId: 'site-1', status: over.ticketStatus ?? TicketStatus.CLOSED },
        requesterId: 'req-1', requesterName: 'BUDI CONTOH', eform: { ...eform }, hardware: null,
    });
    const built: FinalDocumentInput[] = [];
    const finals = { build: jest.fn(async (_c: unknown, _v: number, input: FinalDocumentInput) => { built.push(input); return {}; }) };
    const documents = {
        keepCurrent: jest.fn(async () => { calls.push('keep'); }),
        bump: jest.fn(async (_f: string, _k: string, _l: string, _a: string, m: unknown, issue: (c: unknown, v: number, m: unknown) => unknown) => { await issue(context(), 7, m); return 7; }),
    };
    const stepper = { tellWithin: jest.fn(async (..._args: unknown[]) => async () => undefined) };
    const notifier = { tellRequester: jest.fn(async (..._args: unknown[]) => undefined) };
    const audit = { logAsync: jest.fn() };
    const crypto = { encrypt: jest.fn((v: string) => ({ ciphertext: `enc${v.length}`, iv: 'i', authTag: 't' })), decryptPassword: (row: Row) => {
        if (row.encryptedPassword === 'enc-rusak') throw new Error('Unsupported state or unable to authenticate data');
        return row.encryptedPassword === 'enc-lama' ? 'Lama#2026' : '';
    } };
    const service = new RequestDocumentRepairService(
        { transaction: (cb: (m: unknown) => unknown) => cb(manager) } as never, { load: async () => context() } as never, crypto as never,
        documents as never, finals as never, stepper as never, notifier as never, audit as never,
    );
    return { service, eform, credential, uploads, manager, built, documents, stepper, notifier, audit, calls };
}
const dto = (over: Partial<RepairDocumentDto> = {}): RepairDocumentDto => ({
    uploadId: V1, server: '203.0.113.24', username: 'uji.vpn', password: SECRET, accessExpiresAt: END, signatureData: 'data:image/png;base64,AAAA', reason: REASON, replacesVersion: 6, ...over,
}) as RepairDocumentDto;

describe('RequestDocumentRepairService.repair ("Perbaiki dokumen")', () => {
    it.each([TicketStatus.CLOSED, TicketStatus.RESOLVED])('%s: makes the next version, tells the requester, and moves neither ticket nor request', async (ticketStatus) => {
        const w = world({ ticketStatus });
        await expect(w.service.repair(ICT, TID, dto({ layout: 'TWO_PAGE' }))).resolves.toEqual({ version: 7 });
        expect(w.built).toEqual([expect.objectContaining({
            source: { uploadId: V1 }, layout: 'TWO_PAGE', accessEnd: END, grantedBy: 'RINA CONTOH', correctionReason: REASON,
            // The day the access was given, not today.
            grantedOn: localDateKey(GRANTED_AT, DEFAULT_TIMEZONE),
            access: { server: '203.0.113.24', username: 'uji.vpn', password: SECRET, passwordKept: false },
        })]);
        const [, , told] = w.stepper.tellWithin.mock.calls[0] as [unknown, unknown, Row];
        expect(told).toMatchObject({ phase: 'DOCUMENT_REPAIRED', reason: REASON });
        expect(told.target).toBeUndefined();
        expect(w.eform).toMatchObject({ status: EFormStatus.CONFIRMED, resolvedAt: GRANTED_AT });
        expect(w.notifier.tellRequester).toHaveBeenCalledWith(expect.objectContaining({ requesterId: 'req-1' }), 'Dokumen akses diperbarui', expect.stringContaining(REASON));
    });

    it('refuses a password that ICT\'s note on the access card mentions, new or kept, before anything is written', async () => {
        const noted = (note: string) => world({ eform: { formData: { alasan: 'WFH', dariTanggal: START, sampaiTanggal: END, signedEndDate: END, fulfillmentNotes: note } } });
        const keep = dto({ password: undefined, passwordKept: true });
        for (const [w, input] of [[noted(`pakai ${SECRET}`), dto()], [noted('pakai Lama#2026'), keep]] as const) {
            await expect(w.service.repair(ICT, TID, input)).rejects.toThrow('Catatan ICT di kartu Akses memuat password ini');
            expect(w.calls).toEqual([]);
        }
        const fine = noted('pakai Lama#2026');
        await expect(fine.service.repair(ICT, TID, dto())).resolves.toEqual({ version: 7 });
        expect((fine.eform.formData as Row).fulfillmentNotes).toBe('pakai Lama#2026');
    });

    it('a stored password that cannot be decrypted does not stop the repair and stays as it was stored', async () => {
        const w = world({
            eform: { formData: { alasan: 'WFH', dariTanggal: START, sampaiTanggal: END, signedEndDate: END, fulfillmentNotes: 'Lewat portal' } },
            credential: { id: 'cr-1', encryptedPassword: 'enc-rusak', passwordIv: 'iv', passwordAuthTag: 'tag', notes: '' },
        });
        await expect(w.service.repair(ICT, TID, dto({ password: undefined, passwordKept: true }))).resolves.toEqual({ version: 7 });
        expect(w.credential).toMatchObject({ encryptedPassword: 'enc-rusak', passwordIv: 'iv', passwordAuthTag: 'tag' });
    });

    it('keeps the old final before anything it is drawn from changes', async () => {
        const w = world();
        await w.service.repair(ICT, TID, dto());
        expect(w.calls[0]).toBe('keep');
    });

    it('corrects the login in place: its note, who gave it and when stay', async () => {
        const w = world();
        await w.service.repair(ICT, TID, dto());
        expect(w.manager.delete).not.toHaveBeenCalledWith(EFormCredential, expect.anything());
        expect(w.credential).toMatchObject({ vpnServer: '203.0.113.24', encryptedPassword: `enc${SECRET.length}`, notes: 'Lewat portal', provisionedById: 'it-0' });
        const kept = world();
        await kept.service.repair(ICT, TID, dto({ password: undefined, passwordKept: true }));
        expect(kept.credential).toMatchObject({ encryptedPassword: 'enc-lama', passwordIv: 'iv', passwordKept: true });
    });

    it('an older ticket that never stored a login gets one, dated on the day of the grant', async () => {
        const w = world({ credential: null, eform: { formData: { dariTanggal: START, sampaiTanggal: END, fulfilledWithoutCredentials: true } }, uploads: [{ id: V1, version: 1, status: 'VALIDATED', signedEndDate: null, files: [] }] });
        await expect(w.service.repair(ICT, TID, dto())).rejects.toThrow('belum diketahui');
        await w.service.repair(ICT, TID, dto({ paperEndDate: END }));
        expect(w.manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({ eformRequestId: 'ef-1', accessCreatedAt: new Date(`${localDateKey(GRANTED_AT, DEFAULT_TIMEZONE)}T00:00:00+07:00`) }));
        expect(w.eform.formData).toMatchObject({ fulfilledWithoutCredentials: false });
    });

    it('a request moved from the old pages: ICT is asked for the date on the paper, and the access may not outlast it (Q21)', async () => {
        // What the backfill leaves: one GEN version and the old answers, without any mark of the grant.
        const w = world({
            eform: { formData: { dariTanggal: START, sampaiTanggal: END } }, credential: null, uploads: [{ id: V1, version: 1, status: 'SUPERSEDED', signedEndDate: null, files: [] }],
            revisions: [{ version: 1, label: BACKFILL_LABEL, createdAt: new Date() }],
        });
        await expect(w.service.repair(ICT, TID, dto())).rejects.toThrow('belum diketahui');
        await expect(w.service.repair(ICT, TID, dto({ paperEndDate: dayFromNow(100) }))).rejects.toThrow('melebihi form ber-TTD');
        expect(w.calls).toEqual([]);
        await w.service.repair(ICT, TID, dto({ paperEndDate: END }));
        expect(w.uploads[0]).toMatchObject({ status: 'VALIDATED', signedEndDate: END });
        // No grant version either: the day the old request was finished.
        expect(w.built[0].grantedOn).toBe(localDateKey(GRANTED_AT, DEFAULT_TIMEZONE));
    });

    it('a form picked for the correction is used although it counts as discarded until then; one ICT took back is not', async () => {
        const picked = (files: Row[], extra: Row[] = []) => world({ uploads: [{ id: V1, version: 1, status: 'VALIDATED', signedEndDate: END, files: [] }, { id: V2, version: 2, status: 'DISCARDED', signedEndDate: null, files }, ...extra] });
        const w = picked([{ forRepair: true }]);
        await w.service.repair(ICT, TID, dto({ uploadId: V2, paperEndDate: END }));
        expect(w.uploads.map((u) => u.status)).toEqual(['SUPERSEDED', 'VALIDATED']);
        await expect(picked([{}]).service.repair(ICT, TID, dto({ uploadId: V2, paperEndDate: END }))).rejects.toThrow('sudah dibuang');
        await expect(picked([{ forRepair: true }], [{ id: 'v3', version: 3, status: 'STALE', files: [] }]).service.repair(ICT, TID, dto({ uploadId: V2, paperEndDate: END }))).rejects.toThrow('tidak berlaku lagi');
    });

    it('another form: that one becomes the form in use, the earlier one is history', async () => {
        const w = world();
        await w.service.repair(ICT, TID, dto({ uploadId: V2, paperEndDate: END }));
        expect(w.uploads.map((u) => u.status)).toEqual(['SUPERSEDED', 'VALIDATED']);
        expect(w.uploads[1].signedEndDate).toBe(END);
        expect(w.built[0]).toMatchObject({ source: { uploadId: V2 }, statedPaperEnd: END });
    });

    it('the password is nowhere but in the document and the encrypted login', async () => {
        const w = world();
        await w.service.repair(ICT, TID, dto());
        const told = [w.audit.logAsync, w.stepper.tellWithin, w.documents.bump, w.notifier.tellRequester].flatMap((fn) => (fn.mock.calls as unknown[][]).map((args) => args.filter((arg) => typeof arg !== 'function')));
        expect(JSON.stringify([told, w.eform, w.credential])).not.toContain(SECRET);
        await expect(w.service.repair(ICT, TID, dto({ reason: `Password baru ${SECRET}` }))).rejects.toThrow('tidak boleh memuat password');
    });

    describe('who', () => {
        it.each([UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT])('%s may', async (role) => {
            await expect(world().service.repair({ ...ICT, role }, TID, dto())).resolves.toEqual({ version: 7 });
        });

        it.each([UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE])('%s may not', async (role) => {
            const w = world();
            await expect(w.service.repair({ ...ICT, userId: 'req-1', role }, TID, dto())).rejects.toThrow('Hanya tim IT');
            expect(w.calls).toEqual([]);
        });

        it('ICT of another site may not', async () => {
            const w = world();
            await expect(w.service.repair({ ...ICT, siteId: 'site-2' }, TID, dto())).rejects.toThrow();
            expect(w.calls).toEqual([]);
        });
    });

    describe('refused before anything is written', () => {
        const refused = async (w: ReturnType<typeof world>, over: Partial<RepairDocumentDto>, message: string) => {
            await expect(w.service.repair(ICT, TID, dto(over))).rejects.toThrow(message);
            expect(w.calls).toEqual([]);
            expect(w.documents.bump).not.toHaveBeenCalled();
        };
        const vpnUntil = (end: string) => world({ eform: { formData: { dariTanggal: dayFromNow(-90), sampaiTanggal: end, signedEndDate: end, fulfilledWithoutCredentials: false } } });

        it('a later end than on the signed form, also after ICT gave a shorter one (Q21)', async () => {
            await refused(world(), { accessExpiresAt: dayFromNow(201) }, 'melebihi form ber-TTD');
            const shortened = world({ eform: { formData: { dariTanggal: START, sampaiTanggal: dayFromNow(50), signedEndDate: END, fulfilledWithoutCredentials: false } } });
            await refused(shortened, { accessExpiresAt: dayFromNow(201) }, 'melebihi form ber-TTD');
            await expect(shortened.service.repair(ICT, TID, dto({ accessExpiresAt: dayFromNow(100) }))).resolves.toEqual({ version: 7 });
            expect(shortened.eform.formData).toMatchObject({ sampaiTanggal: dayFromNow(100), signedEndDate: END });
        });

        it('an access that has ended, but not on its last day (Q12)', async () => {
            await refused(vpnUntil(dayFromNow(-1)), { accessExpiresAt: undefined }, 'Masa akses sudah berakhir');
            await refused(vpnUntil(dayFromNow(-1)), {}, 'Masa akses sudah berakhir');
            const lastDay = world({ eform: { formData: { dariTanggal: START, sampaiTanggal: dayFromNow(0), signedEndDate: END, fulfilledWithoutCredentials: false } } });
            await expect(lastDay.service.repair(ICT, TID, dto({ accessExpiresAt: undefined }))).resolves.toEqual({ version: 7 });
        });

        it('a past end, no end at all, or more than 12 months for a VPN', async () => {
            await refused(world(), { accessExpiresAt: dayFromNow(-1) }, 'tidak boleh sebelum hari ini');
            await refused(world(), { accessExpiresAt: '' }, 'Isi tanggal selesai');
            await refused(world(), { accessExpiresAt: null as never }, 'Isi tanggal selesai');
            await refused(world(), { accessExpiresAt: dayFromNow(400) }, 'Maksimal 12 bulan');
        });

        it('no reason, no form, no signature, incomplete access data', async () => {
            await refused(world(), { reason: '  ab ' }, 'Alasan perbaikan minimal 5');
            await refused(world(), { uploadId: undefined }, 'Pilih form ber-TTD');
            await refused(world(), { signatureData: undefined }, 'Tanda tangan wajib');
            await refused(world(), { server: ' ' }, 'IP Server wajib');
            await refused(world(), { password: '' }, 'Username dan password wajib');
        });

        it('a version someone else already replaced', () => refused(world(), { replacesVersion: 5 }, 'baru saja diperbarui'));

        it('a form that no longer counts', () => refused(world({ uploads: [{ id: V1, version: 1, status: 'STALE', files: [] }] }), {}, 'tidak berlaku lagi'));

        it.each([EFormStatus.PENDING_ICT, EFormStatus.AWAITING_CONFIRMATION, EFormStatus.CANCELLED])('a request that is %s', (status) => refused(world({ eform: { status } }), {}, 'belum final'));

        it('Synology NAS', () => refused(world({ eform: { formType: EFormType.SYNOLOGY_NAS } }), {}, 'hanya untuk E-Form dengan form ber-TTD'));
    });

    it('other types: only form and end date; a login they have stays as it is', async () => {
        const w = world({ eform: { formType: EFormType.EMAIL } });
        const plain = { server: undefined, username: undefined, password: undefined };
        await w.service.repair(ICT, TID, dto({ ...plain, accessExpiresAt: dayFromNow(100) }));
        expect(w.built[0].access).toBeNull();
        expect(w.credential).toMatchObject({ encryptedPassword: 'enc-lama', accessExpiresAt: new Date(`${dayFromNow(100)}T00:00:00+07:00`) });
        await expect(world({ eform: { formType: EFormType.WEBSITE } }).service.repair(ICT, TID, dto({ server: undefined }))).rejects.toThrow('hanya untuk akses VPN dan Email');
        const bare = world({ credential: null, eform: { formType: EFormType.WEBSITE, formData: { dariTanggal: START, sampaiTanggal: '', signedEndDate: '', fulfilledWithoutCredentials: true } }, uploads: [{ id: V1, version: 1, status: 'VALIDATED', signedEndDate: '', files: [] }] });
        await expect(bare.service.repair(ICT, TID, dto({ ...plain, accessExpiresAt: '' }))).resolves.toEqual({ version: 7 });
        expect(bare.eform.formData).toMatchObject({ fulfilledWithoutCredentials: true, sampaiTanggal: '' });
    });

    describe('an e-mail account (Q22)', () => {
        const mail = (credential?: Row | null) => world({ eform: { formType: EFormType.EMAIL }, credential });
        const login = { server: undefined, username: 'budi@contoh.test' };

        it('username and first password can be corrected: stored encrypted, never handed to the document', async () => {
            const w = mail();
            await w.service.repair(ICT, TID, dto(login));
            expect(w.credential).toMatchObject({ encryptedUsername: 'enc16', encryptedPassword: `enc${SECRET.length}`, vpnServer: '', notes: 'Lewat portal' });
            expect(w.built[0].access).toBeNull();
            expect(JSON.stringify([w.built, w.eform, w.audit.logAsync.mock.calls, w.stepper.tellWithin.mock.calls.map(([, , told]) => told), w.notifier.tellRequester.mock.calls])).not.toContain(SECRET);
        });

        it('and filled in on a ticket that never had them', async () => {
            const w = mail(null);
            await w.service.repair(ICT, TID, dto(login));
            expect(w.manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({ encryptedPassword: `enc${SECRET.length}`, vpnServer: '' }));
            expect(w.eform.formData).toMatchObject({ fulfilledWithoutCredentials: false });
        });

        it('the stored password may stay, when there is one', async () => {
            const kept = mail();
            await kept.service.repair(ICT, TID, dto({ ...login, password: undefined, passwordKept: true }));
            expect(kept.credential).toMatchObject({ encryptedUsername: 'enc16', encryptedPassword: 'enc-lama' });
            await expect(mail(null).service.repair(ICT, TID, dto({ ...login, password: undefined, passwordKept: true }))).rejects.toThrow('awal email wajib diisi');
        });

        it('half a login or an IP Server is refused', async () => {
            await expect(mail().service.repair(ICT, TID, dto({ ...login, password: undefined }))).rejects.toThrow('Username dan password wajib');
            await expect(mail().service.repair(ICT, TID, dto({ ...login, username: undefined }))).rejects.toThrow('Username dan password wajib');
            await expect(mail().service.repair(ICT, TID, dto({ username: 'a' }))).rejects.toThrow('IP Server hanya untuk VPN');
        });
    });

    it('without a signed form only when nobody had to sign', async () => {
        const system = dto({ uploadId: undefined, systemForm: true } as never);
        const free = world({ flow: { signerPolicy: 'OPTIONAL' } });
        await expect(free.service.repair(ICT, TID, system)).resolves.toEqual({ version: 7 });
        expect(free.built[0]).toMatchObject({ source: null, accessEnd: END });
        // The form used before is no longer the one the document is made from.
        expect(free.uploads.map((u) => u.status)).toEqual(['SUPERSEDED', 'SUPERSEDED']);
        for (const flow of [{ signerPolicy: 'STANDARD', managerName: 'A', gmName: 'B' }, { signerPolicy: 'GM_ONLY', gmName: 'B' }, {}]) {
            const w = world({ flow });
            await expect(w.service.repair(ICT, TID, system)).rejects.toThrow('Pilih form ber-TTD dulu');
            expect(w.calls).toEqual([]);
        }
    });

    it('ICT\'s signature on the form is the one of who corrected it', async () => {
        const w = world();
        await w.service.repair(ICT, TID, dto());
        expect(w.manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({ signerId: 'it-1', signerRole: 'ICT' }));
    });
});

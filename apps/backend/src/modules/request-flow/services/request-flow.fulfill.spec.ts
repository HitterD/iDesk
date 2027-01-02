import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import type { FulfillDto } from '../dto/fulfill.dto';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFulfillFlowService } from './request-fulfill-flow.service';

const IT: FlowActor = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'RM Bagastyo' };
const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const SIGNATURE = 'data:image/png;base64,AAAA';

const dayFromNow = (days: number): string => localDateKey(new Date(Date.now() + days * 86_400_000), DEFAULT_TIMEZONE);

function context(over: { status?: EFormStatus; formType?: EFormType; requesterId?: string; hardware?: boolean; approvalMode?: 'PAPER_UPLOAD' | 'IN_APP'; formData?: Record<string, unknown> } = {}): FlowContext {
    const hardware = over.hardware ? ({ id: 'hr-1', requestNumber: 'HR-1', status: 'INSTALLATION' } as never) : null;
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: over.hardware ? 'HARDWARE' : 'EFORM', route: 'MANAGER', returnedReason: null, reviewedById: 'it-9', documentVersion: 3 } as never,
        ticket: { id: TID, ticketNumber: '221126-QC-0035', siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
        kind: over.hardware ? 'HARDWARE' : 'EFORM', requesterId: over.requesterId ?? 'req-1', requesterName: 'Leony', number: 'F/ICT/04/0120',
        hardware,
        eform: over.hardware ? null : ({ id: 'ef-1', formType: over.formType ?? EFormType.VPN, status: over.status ?? EFormStatus.PENDING_ICT, approvalMode: over.approvalMode ?? 'IN_APP', siteId: 'site-1', formData: over.formData ?? { alasan: 'WFH', sampaiTanggal: dayFromNow(200) } } as never),
        signed: { manager: true, gm: false }, phase: 'other', step: null, approverId: null,
    };
}

const UPLOAD = { id: 'up-1', version: 1, status: 'PENDING_REVIEW' };

function setup(ctx: FlowContext, credentialRow: Record<string, unknown> | null = null, uploadRow: Record<string, unknown> | null = UPLOAD, revisionLabels: string[] = []) {
    const onPaper = ctx.eform?.approvalMode === 'PAPER_UPLOAD' && uploadRow;
    const manager = {
        save: jest.fn(async (_e: unknown, v: unknown) => v),
        create: jest.fn((_e: unknown, v: unknown) => v),
        update: jest.fn(async () => undefined),
        delete: jest.fn(async () => undefined),
        findOne: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? uploadRow : credentialRow)),
        exists: jest.fn(async () => Boolean(credentialRow)),
        find: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? (onPaper ? [uploadRow] : []) : revisionLabels.map((label, i) => ({ id: `r${i}`, label })))),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager };
    const reader = { load: jest.fn(async () => ctx) };
    const credentials = {
        encrypt: jest.fn((v: string) => ({ ciphertext: `enc(${v})`, iv: `iv(${v})`, authTag: `tag(${v})` })),
        decrypt: jest.fn((c: string) => c.replace(/^enc\(|\)$/g, '')),
        decryptPassword: jest.fn((row: { encryptedPassword: string | null }): string => (row.encryptedPassword ? credentials.decrypt(row.encryptedPassword) : '')),
    };
    const documents = { bump: jest.fn(async () => 4) };
    const stepper = { tell: jest.fn(async () => undefined), tellWithin: jest.fn(async () => async () => undefined) };
    const notifier = { tellRequester: jest.fn(async () => undefined) };
    const audit = { logAsync: jest.fn(), log: jest.fn(async (_row: unknown) => undefined) };
    const service = new RequestFulfillFlowService(dataSource as never, reader as never, credentials as never, documents as never, stepper as never, notifier as never, audit as never, { build: jest.fn() } as never);
    return { service, manager, credentials, documents, stepper, notifier, audit };
}

const dto = (over: Partial<FulfillDto> = {}): FulfillDto => ({ mode: 'CREDENTIALS', username: 'leony.r', password: 'S3cret!x', server: 'vpn.example.com', signatureData: SIGNATURE, ...over }) as FulfillDto;

describe('RequestFulfillFlowService.fulfill from "Resolved" (complete)', () => {
    it('skips the requester confirmation: e-form CONFIRMED, FIN revision, skip in the chat', async () => {
        const { service, manager, documents, stepper } = setup(context());

        const result = await service.fulfill(IT, TID, dto({ complete: true }));

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, { status: EFormStatus.CONFIRMED, resolvedAt: expect.any(Date) });
        expect(documents.bump).toHaveBeenCalledWith(expect.anything(), 'FIN', expect.stringContaining('Final'), 'it-1', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            target: TicketStatus.RESOLVED, text: expect.stringContaining('Konfirmasi pemohon dilewati'),
        }));
        expect(result.status).toBe(EFormStatus.CONFIRMED);
    });
});

describe('RequestFulfillFlowService.fulfill', () => {
    it('fulfil with credentials moves to awaiting confirmation and resolves the ticket', async () => {
        const { service, manager, credentials, documents, stepper, notifier } = setup(context());

        const result = await service.fulfill(IT, TID, dto({ server: 'vpn.example.com', note: 'Ganti password saat login pertama' }));

        expect(result).toEqual({ status: EFormStatus.AWAITING_CONFIRMATION, mode: 'CREDENTIALS' });
        expect(credentials.encrypt).toHaveBeenCalledWith('leony.r');
        expect(credentials.encrypt).toHaveBeenCalledWith('S3cret!x');
        expect(manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({
            eformRequestId: 'ef-1', encryptedUsername: 'enc(leony.r)', encryptedPassword: 'enc(S3cret!x)', vpnServer: 'vpn.example.com',
            notes: 'Ganti password saat login pertama', provisionedById: 'it-1',
        }));
        expect(manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({
            eformRequestId: 'ef-1', signerId: 'it-1', signerName: 'RM Bagastyo', signatureData: SIGNATURE, signerRole: 'ICT',
        }));
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.AWAITING_CONFIRMATION,
            formData: expect.objectContaining({ alasan: 'WFH', fulfilledWithoutCredentials: false }),
        }));
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', 'TTD IT — akses diberikan', 'it-1', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            actorId: 'it-1', phase: 'FULFILLED', target: TicketStatus.RESOLVED, text: 'Akses diberikan — Leony diminta mencoba',
        }));
        expect(notifier.tellRequester).toHaveBeenCalledTimes(1);
    });

    it('rejects fulfillment and sends no notice when the ticket state cannot be saved', async () => {
        const { service, stepper, notifier } = setup(context());
        stepper.tellWithin.mockRejectedValueOnce(new Error('ticket save failed'));

        await expect(service.fulfill(IT, TID, dto())).rejects.toThrow('ticket save failed');
        expect(notifier.tellRequester).not.toHaveBeenCalled();
    });

    it('replaces the credentials and the IT signature of an earlier attempt', async () => {
        const { service, manager } = setup(context());
        await service.fulfill(IT, TID, dto());
        expect(manager.delete).toHaveBeenCalledWith(EFormCredential, { eformRequestId: 'ef-1' });
        expect(manager.delete).toHaveBeenCalledWith(EFormSignature, { eformRequestId: 'ef-1', signerRole: 'ICT' });
    });

    it('an Email request ignores the server', async () => {
        const { service, manager } = setup(context({ formType: EFormType.EMAIL }));
        await service.fulfill(IT, TID, dto({ server: 'mail.example.com' }));
        expect(manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({ vpnServer: '' }));
    });

    it('credentials need both a username and a password', async () => {
        const { service, manager, stepper } = setup(context());
        await expect(service.fulfill(IT, TID, dto({ username: '  ' }))).rejects.toThrow(new BadRequestException('Username dan password wajib diisi'));
        await expect(service.fulfill(IT, TID, dto({ password: undefined }))).rejects.toThrow(new BadRequestException('Username dan password wajib diisi'));
        expect(manager.save).not.toHaveBeenCalled();
        expect(stepper.tellWithin).not.toHaveBeenCalled();
    });

    it('fulfil without credentials needs a note', async () => {
        const { service, manager, credentials, stepper } = setup(context({ formType: EFormType.SYNOLOGY_NAS }));
        await expect(service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', signatureData: SIGNATURE } as FulfillDto))
            .rejects.toThrow(new BadRequestException('Catatan wajib diisi (minimal 10 karakter)'));
        await expect(service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note: '123456789', signatureData: SIGNATURE } as FulfillDto))
            .rejects.toBeInstanceOf(BadRequestException);
        expect(stepper.tellWithin).not.toHaveBeenCalled();

        await service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note: 'Folder Finance/Shared ditambahkan', accountName: 'leony.r', signatureData: SIGNATURE } as FulfillDto);

        expect(credentials.encrypt).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalledWith(EFormCredential, expect.anything());
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.AWAITING_CONFIRMATION,
            formData: expect.objectContaining({ fulfillmentNotes: 'Folder Finance/Shared ditambahkan', fulfilledAccountName: 'leony.r', fulfilledWithoutCredentials: true }),
        }));
    });

    it('never puts a secret or the signature into the result', async () => {
        const { service } = setup(context());
        expect(JSON.stringify(await service.fulfill(IT, TID, dto()))).not.toMatch(/S3cret|base64/);
    });

    it('only a processor may fulfil, on their own site, an e-form waiting for IT', async () => {
        await expect(setup(context()).service.fulfill({ ...IT, role: UserRole.USER }, TID, dto())).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context()).service.fulfill({ ...IT, role: UserRole.MANAGER }, TID, dto())).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context()).service.fulfill({ ...IT, siteId: 'site-2' }, TID, dto())).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context({ status: EFormStatus.PENDING_MANAGER })).service.fulfill(IT, TID, dto())).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(context({ hardware: true })).service.fulfill(IT, TID, dto())).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(context()).service.fulfill(IT, 'nope', dto())).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps the end date the paper was signed for when IT gives another one, also when access is given again', async () => {
        const written = (setupOf: ReturnType<typeof setup>) => (setupOf.manager.update.mock.calls as any[]).find(([entity]) => entity === EFormRequest)[2].formData;
        const give = async (formData: Record<string, unknown>, accessExpiresAt: string, upload = {}, paperEndDate?: string) => {
            const made = setup(context({ approvalMode: 'PAPER_UPLOAD', formData }), null, { ...UPLOAD, ...upload });
            await made.service.fulfill(IT, TID, { mode: 'CREDENTIALS', username: 'u', password: 'Fiktif#1', server: 's', accessExpiresAt, paperEndDate } as FulfillDto);
            return written(made);
        };
        const start = localDateKey(new Date(), DEFAULT_TIMEZONE);
        const at = (days: number) => localDateKey(new Date(Date.now() + days * 86_400_000), DEFAULT_TIMEZONE);
        const first = await give({ alasan: 'WFH', dariTanggal: start, sampaiTanggal: at(90) }, at(30));
        expect(first).toMatchObject({ sampaiTanggal: at(30), signedEndDate: at(90) });
        const again = await give({ ...first, accessIssue: { note: 'x', byName: 'y', at: 'z' } }, at(60), { signedEndDate: at(90) });
        expect(again).toMatchObject({ sampaiTanggal: at(60), signedEndDate: at(90) });
        // Given before the signed date was kept: IT has to read it on the paper, its own earlier date is not taken for it.
        const { signedEndDate: _none, ...older } = first;
        await expect(give(older, at(60))).rejects.toThrow('belum diketahui');
        expect(await give(older, at(60), {}, at(90))).not.toHaveProperty('signedEndDate');
    });

    it('PAPER_UPLOAD Form valid completes immediately, marks signed upload VALIDATED, and saves accessExpiresAt without signature', async () => {
        const startStr = localDateKey(new Date(), DEFAULT_TIMEZONE);
        const expiryStr = localDateKey(new Date(Date.now() + 90 * 86_400_000), DEFAULT_TIMEZONE);
        const ctx = context({ approvalMode: 'PAPER_UPLOAD', formData: { alasan: 'WFH', dariTanggal: startStr, sampaiTanggal: expiryStr } });
        const { service, manager, documents, stepper } = setup(ctx, null, { id: 'up-1', version: 1 });

        const result = await service.fulfill(IT, TID, {
            mode: 'CREDENTIALS',
            username: 'leony.r',
            password: 'S3cret!x',
            server: 'vpn.example.com',
            accessExpiresAt: expiryStr,
        } as FulfillDto);

        expect(result).toEqual({ status: EFormStatus.CONFIRMED, mode: 'CREDENTIALS' });
        expect(manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({
            eformRequestId: 'ef-1',
            accessExpiresAt: new Date(`${expiryStr}T00:00:00+07:00`),
        }));
        expect(manager.update).toHaveBeenCalledWith(EFormSignedUpload, { id: 'up-1', eformRequestId: 'ef-1' }, expect.objectContaining({
            status: 'VALIDATED',
            reviewedById: 'it-1',
            signedEndDate: expiryStr,
        }));
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.CONFIRMED,
            resolvedAt: expect.any(Date),
            formData: expect.objectContaining({ sampaiTanggal: expiryStr }),
        }));
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Form valid'), 'it-1', manager, expect.any(Function));
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            target: TicketStatus.RESOLVED,
            phase: 'FULFILLED',
        }));
    });

    it('PAPER_UPLOAD: giving the access again closes the reported issue and writes the next final version', async () => {
        const ctx = context({ approvalMode: 'PAPER_UPLOAD', formData: { alasan: 'WFH', sampaiTanggal: dayFromNow(200), accessIssue: { note: 'Password salah', byName: 'Leony', at: '2026-12-23T08:38:00.000Z' } } });
        const { service, manager, documents, notifier } = setup(ctx, null, { id: 'up-1', version: 1, status: 'VALIDATED' });
        await service.fulfill(IT, TID, dto());
        const written = (manager.update.mock.calls as unknown as [unknown, unknown, { formData?: object }][]).find(([entity]) => entity === EFormRequest)![2];
        expect(written.formData).not.toHaveProperty('accessIssue');
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.any(String), 'it-1', manager, expect.any(Function));
        expect(notifier.tellRequester).toHaveBeenCalledWith(ctx, 'Akses aktif', expect.stringContaining('Akses belum berfungsi'));
    });

    it('rejects accessExpiresAt before today or >366 days from startDate for VPN/Network/Flashdisk', async () => {
        const todayStr = localDateKey(new Date(), DEFAULT_TIMEZONE);
        const yesterdayStr = localDateKey(new Date(Date.now() - 86_400_000), DEFAULT_TIMEZONE);
        const overYearStr = localDateKey(new Date(Date.now() + 370 * 86_400_000), DEFAULT_TIMEZONE);

        const ctx = context({ approvalMode: 'PAPER_UPLOAD', formType: EFormType.VPN, formData: { alasan: 'WFH', dariTanggal: todayStr } });
        await expect(setup(ctx).service.fulfill(IT, TID, dto({ accessExpiresAt: yesterdayStr }) as FulfillDto))
            .rejects.toThrow('Tanggal berakhir tidak boleh sebelum hari ini');
        await expect(setup(ctx).service.fulfill(IT, TID, dto({ accessExpiresAt: overYearStr }) as FulfillDto))
            .rejects.toThrow('Maksimal 12 bulan');

        const webCtx = context({ approvalMode: 'PAPER_UPLOAD', formType: EFormType.WEBSITE, formData: { alasan: 'Riset', dariTanggal: todayStr } });
        await expect(setup(webCtx).service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note: 'Dibuka di firewall', accessExpiresAt: overYearStr } as FulfillDto))
            .resolves.toEqual({ status: EFormStatus.CONFIRMED, mode: 'NO_CREDENTIALS' });
    });
});

describe('RequestFulfillFlowService.fulfill: VPN access data', () => {
    const refused = async (over: Partial<FulfillDto>, message: string, ctx = context()) => {
        const { service, manager, documents, stepper } = setup(ctx);
        await expect(service.fulfill(IT, TID, dto(over))).rejects.toThrow(new BadRequestException(message));
        for (const write of [manager.save, manager.update, manager.delete, documents.bump, stepper.tellWithin]) expect(write).not.toHaveBeenCalled();
    };

    it.each(['IN_APP', 'PAPER_UPLOAD'] as const)('%s: needs credentials, an IP Server and an end date', async (approvalMode) => {
        const ctx = () => context({ approvalMode });
        await refused({ mode: 'NO_CREDENTIALS', note: 'Akses sudah diaktifkan' }, 'Akses VPN wajib dicatat dengan IP Server, Username dan Password', ctx());
        await refused({ server: undefined }, 'IP Server wajib diisi', ctx());
        await refused({ server: '   ' }, 'IP Server wajib diisi', ctx());
        await refused({}, 'Isi tanggal selesai', context({ approvalMode, formData: { alasan: 'WFH' } }));
    });

    it.each(['IN_APP', 'PAPER_UPLOAD'] as const)('%s: never permanent, also not with `accessExpiresAt: null`', async (approvalMode) => {
        await refused({ accessExpiresAt: null as never }, 'Isi tanggal selesai', context({ approvalMode }));
    });

    it('holds the date asked for in an old request to the 12 months too, until IT gives a shorter one', async () => {
        const old = () => context({ formData: { alasan: 'WFH', dariTanggal: dayFromNow(0), sampaiTanggal: dayFromNow(500) } });
        await refused({}, 'Maksimal 12 bulan', old());
        await expect(setup(old()).service.fulfill(IT, TID, dto({ accessExpiresAt: dayFromNow(300) }))).resolves.toMatchObject({ mode: 'CREDENTIALS' });
    });

    it('"Password lama tetap berlaku" stores the access without a password', async () => {
        const { service, manager, credentials, audit } = setup(context());
        await service.fulfill(IT, TID, dto({ password: undefined, passwordKept: true }));
        expect(credentials.encrypt).toHaveBeenCalledTimes(1);
        expect(manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({
            encryptedUsername: 'enc(leony.r)', encryptedPassword: null, passwordIv: null, passwordAuthTag: null, passwordKept: true, vpnServer: 'vpn.example.com',
        }));
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ newValue: expect.objectContaining({ passwordKept: true }) }));
    });

    it('giving access again with the old password carries the stored one over, still encrypted and readable', async () => {
        const old = { encryptedUsername: 'enc(lama)', encryptedPassword: 'enc(S3cret!x)', passwordIv: 'pi', passwordAuthTag: 'pt', passwordKept: false };
        const { service, manager, credentials } = setup(context(), old);
        await service.fulfill(IT, TID, dto({ password: undefined, passwordKept: true, server: '203.0.113.25' }));

        expect(manager.findOne.mock.invocationCallOrder[0]).toBeLessThan(manager.delete.mock.invocationCallOrder[0]);
        expect(credentials.decrypt).not.toHaveBeenCalled();
        const saved = manager.save.mock.calls.find(([entity]) => entity === EFormCredential)![1] as Record<string, unknown>;
        expect(saved).toMatchObject({
            encryptedUsername: 'enc(leony.r)', encryptedPassword: 'enc(S3cret!x)', passwordIv: 'pi', passwordAuthTag: 'pt', passwordKept: true, vpnServer: '203.0.113.25',
        });
        const again = setup(context(), saved);
        for (const actor of [IT, { ...IT, userId: 'req-1', role: UserRole.USER }]) {
            await expect(again.service.credentials(actor, TID)).resolves.toMatchObject({ password: 'S3cret!x', passwordKept: true });
        }
    });

    it('giving access again with a new password drops the stored one', async () => {
        const { service, manager } = setup(context(), { encryptedPassword: 'enc(lama)', passwordIv: 'pi', passwordAuthTag: 'pt' });
        await service.fulfill(IT, TID, dto());
        expect(manager.save).toHaveBeenCalledWith(EFormCredential, expect.objectContaining({ encryptedPassword: 'enc(S3cret!x)', passwordIv: 'iv(S3cret!x)', passwordKept: false }));
    });

    it('refuses a new password together with "Password lama tetap berlaku", and the choice outside VPN', async () => {
        await refused({ passwordKept: true }, 'Kosongkan password bila password lama tetap berlaku');
        await refused({ passwordKept: true, password: undefined }, '"Password lama tetap berlaku" hanya untuk akses VPN dan Email', context({ formType: EFormType.FLASHDISK }));
    });

    it('other types keep their rules: no IP Server needed, and "Tanpa kredensial" still works', async () => {
        for (const formType of Object.values(EFormType).filter((type) => type !== EFormType.VPN)) {
            const { service } = setup(context({ formType, formData: { alasan: 'WFH' } }));
            await expect(service.fulfill(IT, TID, dto({ server: undefined }))).resolves.toMatchObject({ mode: 'CREDENTIALS' });
            await expect(service.fulfill(IT, TID, dto({ mode: 'NO_CREDENTIALS', note: 'Akses sudah diaktifkan' }))).resolves.toMatchObject({ mode: 'NO_CREDENTIALS' });
        }
    });

    it('the password never reaches the audit, the chat, the document label or the notice', async () => {
        for (const over of [{ approvalMode: 'IN_APP' as const }, { approvalMode: 'PAPER_UPLOAD' as const }]) {
            const { service, audit, stepper, documents, notifier } = setup(context(over));
            await service.fulfill(IT, TID, dto());
            const told = [audit.logAsync, stepper.tellWithin, documents.bump, notifier.tellRequester].map((fn) => (fn.mock.calls as unknown[][]).map((args) => args.filter((arg) => typeof arg !== 'function')));
            expect(JSON.stringify(told)).not.toMatch(/S3cret/);
        }
    });
});

describe('RequestFulfillFlowService.credentials', () => {
    const ROW = { encryptedUsername: 'enc(leony.r)', iv: 'i', authTag: 't', encryptedPassword: 'enc(S3cret!x)', passwordIv: 'pi', passwordAuthTag: 'pt', vpnServer: 'vpn.example.com', notes: 'Ganti password', provisionedAt: new Date('2026-11-23T03:00:00Z') };
    const REQUESTER: FlowActor = { userId: 'req-1', role: UserRole.USER, siteId: 'site-9', fullName: 'Leony' };

    it('the requester reads them, wherever IT handled the request', async () => {
        const { service } = setup(context(), ROW);
        await expect(service.credentials(REQUESTER, TID)).resolves.toEqual({
            username: 'leony.r', password: 'S3cret!x', passwordKept: false, server: 'vpn.example.com', note: 'Ganti password', provisionedAt: ROW.provisionedAt,
        });
    });

    const READERS = [UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT];

    it.each(READERS)('%s of the same site reads them, and the read is audited', async (role) => {
        const { service, audit } = setup(context(), ROW);
        await expect(service.credentials({ ...IT, role, siteId: role === UserRole.ADMIN ? null : 'site-1' }, TID)).resolves.toMatchObject({ username: 'leony.r' });
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ userId: 'it-1', action: AuditAction.CREDENTIALS_VIEWED }));
    });

    // The approvers (atasan, GM) come in as MANAGER or USER; every role outside READERS is refused, whatever is added later.
    it.each(Object.values(UserRole).filter((role) => !READERS.includes(role)))('%s who is not the requester cannot read them', async (role) => {
        const { service, credentials, audit } = setup(context(), ROW);
        await expect(service.credentials({ ...IT, userId: 'mgr-1', role }, TID)).rejects.toBeInstanceOf(ForbiddenException);
        expect(credentials.decrypt).not.toHaveBeenCalled();
        expect(audit.log).not.toHaveBeenCalled();
    });

    it('e-mail credentials follow the same rule: the requester and ICT of the site, nobody else', async () => {
        const email = () => context({ formType: EFormType.EMAIL, status: EFormStatus.CONFIRMED });
        for (const actor of [REQUESTER, IT, { ...IT, role: UserRole.AGENT }]) await expect(setup(email(), ROW).service.credentials(actor, TID)).resolves.toMatchObject({ username: 'leony.r', password: 'S3cret!x' });
        for (const actor of [{ ...IT, userId: 'mgr-1', role: UserRole.MANAGER }, { ...REQUESTER, userId: 'gm-1' }, { ...IT, siteId: 'site-2' }]) {
            const { service, credentials } = setup(email(), ROW);
            await expect(service.credentials(actor, TID)).rejects.toBeInstanceOf(ForbiddenException);
            expect(credentials.decrypt).not.toHaveBeenCalled();
        }
    });

    it('says the old password stays valid when none was stored', async () => {
        const { service } = setup(context(), { ...ROW, encryptedPassword: null, passwordIv: null, passwordAuthTag: null, passwordKept: true });
        await expect(service.credentials(REQUESTER, TID)).resolves.toMatchObject({ username: 'leony.r', password: '', passwordKept: true });
    });

    it('an AGENT of another site, another requester and ICT of another site are refused before any decryption', async () => {
        for (const actor of [
            { ...IT, role: UserRole.AGENT, siteId: 'site-2' },
            { ...REQUESTER, userId: 'someone-else' },
            { ...IT, siteId: 'site-2' },
        ]) {
            const { service, credentials } = setup(context(), ROW);
            await expect(service.credentials(actor, TID)).rejects.toBeInstanceOf(ForbiddenException);
            expect(credentials.decrypt).not.toHaveBeenCalled();
        }
    });

    it('a credential read is audited before it is disclosed: no audit, no secrets', async () => {
        const { service, audit } = setup(context(), ROW);
        audit.log.mockRejectedValueOnce(new Error('audit down'));
        await expect(service.credentials(REQUESTER, TID)).rejects.toThrow('audit down');
    });

    it('credential reads are logged, without the secrets', async () => {
        const { service, audit } = setup(context(), ROW);
        await service.credentials(REQUESTER, TID);
        expect(audit.log).toHaveBeenCalledTimes(1);
        const row = audit.log.mock.calls[0][0];
        expect(row).toMatchObject({ userId: 'req-1', action: AuditAction.CREDENTIALS_VIEWED, entityType: 'EFormRequest', entityId: 'ef-1' });
        expect(JSON.stringify(row)).not.toMatch(/S3cret|leony\.r|enc\(/);
    });

    it('says so when no credentials were issued, and refuses a hardware ticket', async () => {
        await expect(setup(context(), null).service.credentials(REQUESTER, TID)).rejects.toBeInstanceOf(NotFoundException);
        await expect(setup(context({ hardware: true }), ROW).service.credentials(REQUESTER, TID)).rejects.toBeInstanceOf(ConflictException);
    });

    it('supports useSavedSignature and saveForNext while passing request IP & signatureSource to AuditService', async () => {
        const ctx = context();
        const { manager, credentials, documents, stepper, notifier, audit } = setup(ctx);
        const userSignatures = {
            prepareSigningSnapshot: jest.fn(async () => ({ signatureData: SIGNATURE, source: 'draw' as const, shouldSaveForNext: true })),
            commitSavedSignatureIfRequested: jest.fn(async () => true),
        };
        const svc = new RequestFulfillFlowService(
            { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager } as never,
            { load: jest.fn(async () => ctx) } as never,
            credentials as never, documents as never, stepper as never, notifier as never, audit as never, { build: jest.fn() } as never, userSignatures as never,
        );
        const req = { ip: '10.0.0.15' } as any;

        await svc.fulfill(IT, TID, dto({ saveForNext: true, signatureSource: 'draw' }), req);

        expect(userSignatures.commitSavedSignatureIfRequested).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'it-1', signatureData: SIGNATURE, shouldSaveForNext: true, request: req,
        }));
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            signatureSource: 'draw',
            savedForNext: true,
        }));
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'it-1',
            request: req,
            newValue: expect.objectContaining({ signatureSource: 'draw', savedForNext: true }),
        }));
    });
});

describe('RequestFulfillFlowService.fulfill withoutRequester mode (BIGIS #42)', () => {
    it('closes paper upload administratively without recording or notifying a grant', async () => {
        const ctx = context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD', formType: EFormType.VPN, formData: { alasan: 'WFH' } });
        const { service, manager, documents, stepper, notifier, audit } = setup(ctx);

        const note = 'Bukti tanda tangan belum diterima';
        const result = await service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note, withoutRequester: true });

        expect(result).toEqual({ status: EFormStatus.CANCELLED, mode: 'NO_CREDENTIALS' });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.CANCELLED,
            resolvedAt: expect.any(Date),
            formData: { alasan: 'WFH', administrativeClosureReason: note },
        }));
        expect(manager.save).not.toHaveBeenCalled();
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Ditutup tanpa pemberian akses'), 'it-1', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            phase: 'CLOSED_WITHOUT_ACCESS', target: TicketStatus.CLOSED, reason: note,
        }));
        expect(notifier.tellRequester).toHaveBeenCalledWith(ctx, 'Ditutup tanpa pemberian akses', expect.stringContaining(note));
        expect(audit.logAsync).not.toHaveBeenCalledWith(expect.objectContaining({ action: AuditAction.EFORM_FULFILL }));
    });

    it('an access given earlier survives the closing: credentials kept and readable, and nothing says it was never given', async () => {
        const ctx = context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD', formData: { alasan: 'WFH' } });
        const { service, manager, documents, stepper, notifier } = setup(ctx, null, null, ['Dibuat dari pengajuan', 'Form valid & akses diberikan — Bagas', 'Isian diubah oleh Leony']);
        await service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note: 'Form baru tidak dikirim', withoutRequester: true });

        expect(manager.delete).not.toHaveBeenCalled();
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ formData: { alasan: 'WFH', administrativeClosureReason: 'Form baru tidak dikirim', accessKeptOnClosure: true, givenEndDate: '' } }));
        const said = JSON.stringify([(documents.bump.mock.calls as unknown[][])[0][2], (stepper.tellWithin.mock.calls as unknown[][])[0][2], (notifier.tellRequester.mock.calls as unknown[][])[0].slice(1)]);
        expect(said).toContain('Ditutup tanpa form ber-TTD baru');
        expect(said).not.toContain('tanpa pemberian akses');

        const row = { encryptedUsername: 'enc(leony.r)', encryptedPassword: 'enc(S3cret!x)', provisionedAt: new Date() };
        const reader = { ...IT, userId: 'req-1', role: UserRole.USER };
        const closed = (formData: Record<string, unknown>) => setup(context({ status: EFormStatus.CANCELLED, formData }), row).service.credentials(reader, TID);
        await expect(closed({ administrativeClosureReason: 'x', accessKeptOnClosure: true })).resolves.toMatchObject({ username: 'leony.r' });
        await expect(closed({ administrativeClosureReason: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('remembers when the access that stays ends: the credentials first, then what was given, never the period asked for since', async () => {
        const close = async (formData: Record<string, unknown>, row: Record<string, unknown> | null) => {
            const made = setup(context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD', formData }), row, null, ['Form valid & akses diberikan — Bagas']);
            await made.service.fulfill(IT, TID, { mode: 'NO_CREDENTIALS', note: 'Form baru tidak dikirim', withoutRequester: true });
            return (made.manager.update.mock.calls as any[]).find(([entity]) => entity === EFormRequest)[2].formData.givenEndDate;
        };
        const asked = { sampaiTanggal: '2027-12-31', givenEndDate: '2027-06-30' };
        expect(await close(asked, { accessExpiresAt: new Date('2027-05-31T00:00:00+07:00') })).toBe('2027-05-31');
        expect(await close(asked, null)).toBe('2027-06-30');
        expect(await close({ ...asked, givenEndDate: '' }, null)).toBe('');
        // Only a revision was asked for: the answers still hold the date IT gave.
        expect(await close({ sampaiTanggal: '2027-04-30', fulfilledWithoutCredentials: true }, null)).toBe('2027-04-30');
    });

    it('rejects withoutRequester on appr_mgr, appr_gm, review, and PENDING_ICT', async () => {
        for (const status of [EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM, EFormStatus.PENDING_REVIEW, EFormStatus.PENDING_ICT]) {
            const ctx = context({ status, approvalMode: 'PAPER_UPLOAD' });
            await expect(setup(ctx).service.fulfill(IT, TID, {
                mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
            } as FulfillDto)).rejects.toBeInstanceOf(ConflictException);
        }
    });

    it('requires note even in CREDENTIALS mode when withoutRequester is true, and enforces ICT + site', async () => {
        const ctx = context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD' });
        await expect(setup(ctx).service.fulfill(IT, TID, {
            mode: 'CREDENTIALS', username: 'u', password: 'p', note: '', withoutRequester: true,
        } as FulfillDto)).rejects.toThrow('Catatan wajib diisi');
        await expect(setup(ctx).service.fulfill({ ...IT, role: UserRole.USER }, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
        } as FulfillDto)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(ctx).service.fulfill({ ...IT, siteId: 'site-2' }, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
        } as FulfillDto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each([
        { mode: 'CREDENTIALS', username: 'user', password: 'test-only' },
        { username: 'user' }, { password: 'test-only' }, { server: 'server' }, { accountName: 'existing' },
        { accessExpiresAt: '2099-01-01' }, { signatureData: 'signature' }, { useSavedSignature: true }, { complete: true },
    ])('rejects grant fields %j without writing anything', async (extra) => {
        const { service, manager } = setup(context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD' }));
        await expect(service.fulfill(IT, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true, ...extra,
        } as FulfillDto)).rejects.toThrow('Penutupan administratif hanya menerima alasan');
        expect(manager.update).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalled();
    });

    it.each([
        { role: UserRole.ADMIN, siteId: 'site-2' }, { role: UserRole.ADMIN, siteId: null }, { role: UserRole.AGENT, siteId: 'site-2' }, { role: UserRole.AGENT, siteId: null },
        { role: UserRole.USER }, { role: UserRole.MANAGER },
    ])('rejects out-of-scope actor %j', async (over) => {
        const { service } = setup(context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD' }));
        await expect(service.fulfill({ ...IT, ...over }, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
        })).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('accepts AGENT of the same site, consistent with the install stage', async () => {
        const ctx = context({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, approvalMode: 'PAPER_UPLOAD', formType: EFormType.VPN });
        const result = await setup(ctx).service.fulfill({ ...IT, role: UserRole.AGENT }, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
        });
        expect(result).toEqual({ status: EFormStatus.CANCELLED, mode: 'NO_CREDENTIALS' });
    });

    it('is idempotent on double submit after already completing withoutRequester', async () => {
        const ctx = context({
            status: EFormStatus.CANCELLED,
            approvalMode: 'PAPER_UPLOAD',
            formData: { administrativeClosureReason: 'Bukti tidak diterima' },
        });
        const { service, manager, stepper, notifier } = setup(ctx);

        const result = await service.fulfill(IT, TID, {
            mode: 'NO_CREDENTIALS', note: 'Keterangan valid', withoutRequester: true,
        } as FulfillDto);

        expect(result).toEqual({ status: EFormStatus.CANCELLED, mode: 'NO_CREDENTIALS' });
        expect(manager.update).not.toHaveBeenCalled();
        expect(stepper.tellWithin).not.toHaveBeenCalled();
        expect(notifier.tellRequester).not.toHaveBeenCalled();
    });

    it('never leaks credentials or allows fulfill for a cross-site AGENT_OPERATIONAL_SUPPORT who filed the ticket (createdById)', async () => {
        const ctx = context({ status: EFormStatus.CONFIRMED, approvalMode: 'PAPER_UPLOAD' });
        Object.assign(ctx.ticket, { createdById: 'it-creator', siteId: 'site-bdg' });
        const creatorActor: FlowActor = { userId: 'it-creator', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-spj', fullName: 'Nadia' };
        const { service, credentials } = setup(ctx, { id: 'c-1', encryptedUsername: 'enc(u)', encryptedPassword: 'enc(p)' });
        await expect(service.credentials(creatorActor, TID)).rejects.toBeInstanceOf(ForbiddenException);
        expect(credentials.decrypt).not.toHaveBeenCalled();

        const pendingCtx = context({ status: EFormStatus.PENDING_ICT, approvalMode: 'PAPER_UPLOAD' });
        Object.assign(pendingCtx.ticket, { createdById: 'it-creator', siteId: 'site-bdg' });
        await expect(setup(pendingCtx).service.fulfill(creatorActor, TID, dto())).rejects.toBeInstanceOf(ForbiddenException);
    });
});

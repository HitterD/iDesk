import { promises as fs } from 'fs';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import type { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { EformSignedUploadService } from './eform-signed-upload.service';
import { uploadEndOf } from '../domain/signed-period';

jest.mock('./chat-attachment.helper', () => ({
    ...jest.requireActual('./chat-attachment.helper'),
    loadChatAttachment: jest.fn(async () => ({ diskPath: '/x/tickets/t/form.pdf', name: 'VPN Ive TTD.pdf', senderName: 'Ive', size: 2048 })),
    copyChatAttachment: jest.fn(async () => 'copied-1.pdf'),
}));
jest.mock('../../../shared/core/validators/magic-bytes.validator', () => ({
    ...jest.requireActual('../../../shared/core/validators/magic-bytes.validator'),
    validateFileMagicBytes: jest.fn(() => true),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const helper = require('./chat-attachment.helper') as { loadChatAttachment: jest.Mock; copyChatAttachment: jest.Mock };

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const UPID = '11111111-2222-4333-8444-555555556666';
const FID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const REQUESTER: FlowActor = { userId: 'req-1', role: UserRole.USER, siteId: 'site-1', fullName: 'Leony' };
const ICT: FlowActor = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'Bagas' };

const pdfFile = (over: Partial<Express.Multer.File> = {}): Express.Multer.File => ({
    originalname: 'form-ttd.pdf',
    mimetype: 'application/pdf',
    size: 2048,
    filename: '11111111-1111-4111-8111-111111111111.pdf',
    buffer: Buffer.from('%PDF-1.4\n'),
    ...over,
} as Express.Multer.File);

function makeCtx(over: {
    status?: EFormStatus;
    approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
    formType?: EFormType;
    siteId?: string;
} = {}): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: 'EFORM', route: 'MANAGER', managerId: null, gmId: null } as never,
        ticket: { id: TID, ticketNumber: '221126-QC-0035', siteId: over.siteId ?? 'site-1', status: TicketStatus.IN_PROGRESS } as never,
        kind: 'EFORM',
        requesterId: 'req-1',
        requesterName: 'Leony',
        number: 'F/ICT/04/0120',
        hardware: null,
        eform: {
            id: 'ef-1',
            formType: over.formType ?? EFormType.VPN,
            status: over.status ?? EFormStatus.AWAITING_SIGNED_UPLOAD,
            approvalMode: over.approvalMode ?? 'PAPER_UPLOAD',
            formData: { alasan: 'Kerja remote' },
        } as never,
        signed: { manager: false, gm: false },
        phase: 'other',
        step: null,
        approverId: null,
    };
}

function setup(ctx: FlowContext, latestUpload: Partial<EFormSignedUpload> | null = null) {
    const saved: EFormSignedUpload[] = [];
    const manager = {
        create: jest.fn((_e: unknown, v: unknown) => v),
        save: jest.fn(async (_e: unknown, v: any) => {
            const row = { id: v.id ?? UPID, ...v };
            saved.push(row);
            return row;
        }),
        update: jest.fn(async () => undefined),
        findOne: jest.fn(async () => latestUpload),
        find: jest.fn(async () => (latestUpload ? [latestUpload] : [])),
        query: jest.fn(async (): Promise<unknown[]> => []),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager };
    const reader = { load: jest.fn(async () => ctx) };
    const stepper = { tellWithin: jest.fn(async () => async () => undefined) };
    const notifier = { tellIctOnUpload: jest.fn(async () => undefined), tellRequester: jest.fn(async () => undefined) };
    const eformPdf = { generatePdf: jest.fn(async () => Buffer.from('%PDF-1.4-draft')) };
    const userRepo = { findOne: jest.fn(async () => ({ fullName: 'Leony Rustandy', email: 'l@sja.id', jobTitle: 'QA', department: { name: 'QC' } })) };
    const userSignatures = { prepareSigningSnapshot: jest.fn(async () => ({ signatureData: 'data:image/png;base64,AAA' })) };
    const audit = { logAsync: jest.fn() };
    const service = new EformSignedUploadService(
        dataSource as never,
        reader as never,
        stepper as never,
        notifier as never,
        eformPdf as never,
        userRepo as never,
        userSignatures as never,
        audit as never,
    );
    return { service, manager, saved, stepper, notifier, eformPdf, audit, userRepo };
}


const MID = '0b6d3c4e-1111-4222-8333-444455550001';

describe('EformSignedUploadService: another form for a document that is already final', () => {
    const chat = { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf' };
    const final = (over: Record<string, unknown> = {}, formData: Record<string, unknown> = {}) => {
        const ctx = makeCtx({ status: EFormStatus.CONFIRMED });
        Object.assign(ctx.eform!, { formData: { sampaiTanggal: '2099-01-31', fulfilledWithoutCredentials: false, ...formData }, ...over });
        return ctx;
    };

    it('ICT: stored as the next version, with nothing told or moved yet and its own end date still to be read', async () => {
        const { service, saved, manager, stepper, notifier } = setup(final(), { version: 1, status: 'VALIDATED', files: [] });
        await expect(service.upload(ICT, TID, [], { repair: true, chat })).resolves.toMatchObject({ version: 2 });
        expect(saved[0]).toMatchObject({ signedEndDate: null, status: 'DISCARDED', files: [expect.objectContaining({ forRepair: true })] });
        expect(manager.update).not.toHaveBeenCalledWith(EFormRequest, expect.anything(), expect.anything());
        expect(stepper.tellWithin).not.toHaveBeenCalled();
        expect(notifier.tellIctOnUpload).not.toHaveBeenCalled();
    });

    it('a request moved from the old pages has no grant mark: its paper date is still asked for', async () => {
        const { service, saved } = setup(final({}, { fulfilledWithoutCredentials: undefined }));
        await service.upload(ICT, TID, [], { repair: true, chat });
        expect(saved[0].signedEndDate).toBeNull();
        expect(uploadEndOf(final({}, { fulfilledWithoutCredentials: undefined }).eform!, saved[0])).toBeNull();
    });

    it('nobody without the repair mark, and never the requester or another role', async () => {
        await expect(setup(final()).service.upload(ICT, TID, [pdfFile()])).rejects.toThrow('sudah selesai');
        await expect(setup(final()).service.upload(REQUESTER, TID, [pdfFile()])).rejects.toThrow('sudah selesai');
        await expect(setup(final()).service.upload(REQUESTER, TID, [pdfFile()], { repair: true })).rejects.toThrow('Hanya tim IT');
        await expect(setup(final()).service.upload({ ...ICT, role: UserRole.MANAGER }, TID, [pdfFile()], { repair: true })).rejects.toThrow('Hanya tim IT');
        await expect(setup(final()).service.upload({ ...ICT, siteId: 'site-2' }, TID, [pdfFile()], { repair: true })).rejects.toThrow('Hanya tim IT');
    });

    it('not before the document is final, after the access ended, or for Synology NAS', async () => {
        await expect(setup(makeCtx()).service.upload(ICT, TID, [pdfFile()], { repair: true })).rejects.toThrow('belum final');
        await expect(setup(final({}, { sampaiTanggal: '2020-01-31' })).service.upload(ICT, TID, [pdfFile()], { repair: true })).rejects.toThrow('sudah berakhir');
        await expect(setup(final({ formType: EFormType.SYNOLOGY_NAS })).service.upload(ICT, TID, [pdfFile()], { repair: true })).rejects.toThrow('hanya untuk E-Form dengan form ber-TTD');
    });

    it('a form a document was made from cannot be discarded, nor anything on a finished request', async () => {
        const row = { id: UPID, version: 2, status: 'SUPERSEDED' as const, files: [] };
        await expect(setup(final(), row).service.discard(ICT, TID, UPID)).rejects.toThrow('tidak bisa dibuang');
        const again = setup(makeCtx({ approvalMode: 'IN_APP', status: EFormStatus.PENDING_ICT }), row);
        again.manager.find.mockResolvedValue([{ signedFormSource: { uploadId: UPID } }] as never);
        await expect(again.service.discard(ICT, TID, UPID)).rejects.toThrow('tidak bisa dibuang');
    });
});

describe('EformSignedUploadService.getFile: a discarded form may be someone else\'s', () => {
    const ctx = () => { const c = makeCtx({ status: EFormStatus.CONFIRMED }); Object.assign(c.flow, { managerId: 'mgr-1', gmId: 'gm-1' }); return c; };
    const row = (status: EFormSignedUpload['status']) => ({
        id: UPID, version: 1, status,
        files: [{ id: FID, storedName: `${UPID}.pdf`, fileName: 'orang lain.pdf', mimeType: 'application/pdf', sizeBytes: 1, original: { id: MID, storedName: `${FID}.pdf`, sizeBytes: 1 } }],
    });
    const open = (viewer: { userId: string; role: UserRole; siteId: string }, status: EFormSignedUpload['status'], file = FID) => setup(ctx(), row(status)).service.getFile(viewer, TID, UPID, file);

    it.each([
        ['requester', { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' }],
        ['approver', { userId: 'mgr-1', role: UserRole.USER, siteId: 'site-1' }],
        ['GM', { userId: 'gm-1', role: UserRole.MANAGER, siteId: 'site-1' }],
        ['manager of the site', { userId: 'x', role: UserRole.MANAGER, siteId: 'site-1' }],
        ['approver who is ICT of another site', { userId: 'mgr-1', role: UserRole.AGENT, siteId: 'site-2' }],
    ])('%s: opens the others, not a discarded one or its original', async (_who, viewer) => {
        await expect(open(viewer, 'SUPERSEDED')).resolves.toMatchObject({ fileName: 'orang lain.pdf' });
        await expect(open(viewer, 'DISCARDED')).rejects.toThrow('tidak ditemukan');
        await expect(open(viewer, 'DISCARDED', MID)).rejects.toThrow('tidak ditemukan');
    });

    it.each([UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT])('%s of the site opens it', async (role) => {
        await expect(open({ userId: 'it', role, siteId: 'site-1' }, 'DISCARDED')).resolves.toMatchObject({ fileName: 'orang lain.pdf' });
    });
});

describe('EformSignedUploadService.upload from the chat', () => {
    it('ICT on behalf of the requester: uses the file sent in the chat as the next signed-form version', async () => {
        const { service, saved, manager, stepper } = setup(makeCtx(), null);
        const res = await service.upload(ICT, TID, [], { chat: { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf' } });

        expect(helper.loadChatAttachment).toHaveBeenCalledWith(expect.anything(), TID, MID, '/uploads/tickets/t/form.pdf', expect.objectContaining({ maxBytes: 10 * 1024 * 1024 }));
        expect(res.version).toBe(1);
        expect(saved[0].files[0]).toMatchObject({ storedName: 'copied-1.pdf', fileName: 'VPN Ive TTD.pdf', mimeType: 'application/pdf', sizeBytes: 2048 });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.PENDING_ICT }));
        expect(stepper.tellWithin).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ text: expect.stringContaining('dari chat (VPN Ive TTD.pdf)') }));
    });

    it('an uploaded file wins over chat fields sent alongside it', async () => {
        const { service, saved } = setup(makeCtx(), null);
        await service.upload(ICT, TID, [pdfFile()], { chat: { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf' } });
        expect(helper.loadChatAttachment).not.toHaveBeenCalled();
        expect(saved[0].files[0].fileName).toBe('form-ttd.pdf');
    });
});

describe('a chat file turned into the signed form in one click', () => {
    const CHAT = { chat: { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf' } };
    const inInternalNote = () => helper.loadChatAttachment.mockResolvedValueOnce({ diskPath: '/x', name: 'catatan.pdf', senderName: 'Bagas', size: 10, internal: true });

    it('lets the requester do it, and remembers which chat file it was and who sent it', async () => {
        const { service, saved, notifier } = setup(makeCtx());
        await service.upload(REQUESTER, TID, [], CHAT);
        expect(saved[0].files[0].chat).toEqual({ path: '/uploads/tickets/t/form.pdf', senderName: 'Ive' });
        expect(notifier.tellIctOnUpload).toHaveBeenCalled();
    });

    it.each([
        ['another user', { ...REQUESTER, userId: 'other' }],
        ['a manager', { ...REQUESTER, userId: 'mgr', role: UserRole.MANAGER }],
        ['ICT of another site', { ...ICT, siteId: 'site-2' }],
    ])('refuses %s and leaves no copy behind', async (_who, actor) => {
        const { service, saved } = setup(makeCtx());
        const removed = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        await expect(service.upload(actor as FlowActor, TID, [], CHAT)).rejects.toThrow('Hanya pemohon atau tim ICT');
        expect(saved).toHaveLength(0);
        expect(removed).toHaveBeenCalledWith(expect.stringContaining('copied-1.pdf'));
        removed.mockRestore();
    });

    it('a file from an internal note does not exist for the requester', async () => {
        inInternalNote();
        const { service, saved } = setup(makeCtx());
        await expect(service.upload(REQUESTER, TID, [], CHAT)).rejects.toThrow('Lampiran chat tidak ditemukan');
        expect(saved).toHaveLength(0);
    });

    it('ICT may use one, without pointing the requester at the note', async () => {
        inInternalNote();
        const { service, saved, stepper } = setup(makeCtx());
        await service.upload(ICT, TID, [], CHAT);
        expect(saved[0].files[0].chat).toBeUndefined();
        const told = (stepper.tellWithin.mock.calls as unknown as Array<[unknown, unknown, { text: string }]>)[0][2].text;
        expect(told).toContain('mengunggah form ber-TTD');
        expect(told).not.toContain('catatan.pdf');
    });

    it('a file sent before the answers were last edited does not get the date of the new answers', async () => {
        const ctx = makeCtx();
        ctx.eform!.formData = { sampaiTanggal: '2027-12-31' };
        const older = setup(ctx);
        older.manager.query.mockResolvedValue([{}]);
        await older.service.upload(REQUESTER, TID, [], CHAT);
        expect(older.saved[0].signedEndDate).toBeNull();
        expect(uploadEndOf(ctx.eform!, older.saved[0])).toBeNull();

        const newer = setup(ctx);
        await newer.service.upload(REQUESTER, TID, [], CHAT);
        expect(uploadEndOf(ctx.eform!, newer.saved[0])).toBe('2027-12-31');
    });

    it('pressing twice keeps one version', async () => {
        const inUse = { id: UPID, version: 1, status: 'PENDING_REVIEW', files: [{ chat: { path: '/uploads/tickets/t/form.pdf', senderName: 'Ive' } }] };
        const { service, saved, stepper } = setup(makeCtx({ status: EFormStatus.PENDING_ICT }), inUse as never);
        const removed = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        await expect(service.upload(ICT, TID, [], CHAT)).resolves.toBe(inUse);
        expect(saved).toHaveLength(0);
        expect(stepper.tellWithin).not.toHaveBeenCalled();
        expect(removed).toHaveBeenCalledTimes(1);
        removed.mockRestore();
    });

    it.each([
        ['STALE', 'tidak berlaku lagi karena isian permintaan berubah'],
        ['REVISION_REQUESTED', 'ICT sudah meminta revisi'],
    ])('a paper that no longer counts (%s) cannot come back from the chat', async (status, why) => {
        const old = { id: UPID, version: 1, status, files: [{ chat: { path: '/uploads/tickets/t/form.pdf', senderName: 'Ive' } }] };
        const { service, saved } = setup(makeCtx(), old as never);
        await expect(service.upload(REQUESTER, TID, [], CHAT)).rejects.toThrow(why);
        expect(saved).toHaveLength(0);
    });

    it('a file ICT took back can be picked again', async () => {
        const discarded = { id: UPID, version: 1, status: 'DISCARDED', files: [{ chat: { path: '/uploads/tickets/t/form.pdf', senderName: 'Ive' } }] };
        const { service, saved } = setup(makeCtx({ approvalMode: 'IN_APP', status: EFormStatus.PENDING_GM }), discarded as never);
        await service.upload(ICT, TID, [], CHAT);
        expect(saved[0].version).toBe(2);
    });

    it('an earlier chat file that was only replaced can be used again', async () => {
        const replaced = { id: 'old', version: 1, status: 'SUPERSEDED', files: [{ chat: { path: '/uploads/tickets/t/form.pdf', senderName: 'Ive' } }] };
        const newest = { id: UPID, version: 2, status: 'PENDING_REVIEW', files: [{}] };
        const { service, saved, manager } = setup(makeCtx({ status: EFormStatus.PENDING_ICT }), newest as never);
        manager.find.mockResolvedValue([newest, replaced] as never);
        await service.upload(REQUESTER, TID, [], CHAT);
        expect(saved[0].version).toBe(3);
    });
});

beforeEach(() => jest.clearAllMocks());

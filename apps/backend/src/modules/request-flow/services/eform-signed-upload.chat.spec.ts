import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import type { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { EformSignedUploadService } from './eform-signed-upload.service';

jest.mock('./chat-attachment.helper', () => ({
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

beforeEach(() => jest.clearAllMocks());

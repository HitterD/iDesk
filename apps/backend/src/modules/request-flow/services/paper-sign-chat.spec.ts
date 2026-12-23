import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { PaperSignDto } from '../dto/paper-sign.dto';
import type { RequestFlow } from '../entities/request-flow.entity';
import type { FlowContext } from './request-flow-reader';
import { paperQrNote, RequestFlowReviewService, type FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';

jest.mock('./chat-attachment.helper', () => ({
    loadChatAttachment: jest.fn(async () => ({ diskPath: '/x/tickets/t/form.pdf', name: 'VPN Ive TTD.pdf', senderName: 'Ive', size: 1000 })),
    copyChatAttachment: jest.fn(async () => 'copied-1.pdf'),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const helper = require('./chat-attachment.helper') as { loadChatAttachment: jest.Mock; copyChatAttachment: jest.Mock };

const IT: FlowActor = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'Raka' };
const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const MID = '0b6d3c4e-1111-4222-8333-444455550001';

function ctx(step: 'MANAGER' | 'GM', signed: { manager: boolean; gm: boolean }, version = 3): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: 'EFORM', route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', documentVersion: version, returnedReason: null } as RequestFlow,
        ticket: { id: TID, ticketNumber: 'T-1', siteId: 'site-1' } as never,
        kind: 'EFORM', requesterId: 'req-1', requesterName: 'Ive', number: 'F/1',
        hardware: null,
        eform: { id: 'ef-1', formType: EFormType.VPN, status: step === 'MANAGER' ? EFormStatus.PENDING_MANAGER : EFormStatus.PENDING_GM } as never,
        signed, phase: 'approval', step, approverId: step === 'MANAGER' ? 'mgr-1' : 'gm-1',
    };
}

function setup(contexts: FlowContext[]) {
    const manager = {
        save: jest.fn(async (_e: unknown, v: unknown) => v), create: jest.fn((_e: unknown, v: unknown) => v),
        update: jest.fn(async () => undefined), delete: jest.fn(async () => undefined), findOne: jest.fn(async () => null),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager: { findOne: jest.fn(async () => null) } };
    const reader = { load: jest.fn() };
    contexts.forEach((c) => reader.load.mockResolvedValueOnce(c));
    reader.load.mockResolvedValue({ ...contexts[contexts.length - 1], phase: 'fulfill', step: null, approverId: null });
    let v = 3;
    const documents = { bump: jest.fn(async () => (v += 1)), attachScan: jest.fn(async () => undefined) };
    const linked = { record: jest.fn(async () => undefined), recordWithin: jest.fn(async () => async () => undefined) };
    const hardware = {};
    const notifier = { askApprover: jest.fn(async () => undefined), tellRequester: jest.fn(async () => undefined), tellUser: jest.fn(async () => undefined), tellIct: jest.fn(async () => undefined) };
    const userRepo = { findOne: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, fullName: where.id === 'gm-1' ? 'Maria GM' : 'Budi Atasan' })) };
    const audit = { logAsync: jest.fn() };
    const stepper = new RequestFlowStepper(hardware as never, documents as never, linked as never);
    const service = new RequestFlowReviewService(
        dataSource as never, reader as never, stepper, documents as never, notifier as never, hardware as never, { emit: jest.fn() } as never,
        userRepo as never, undefined, audit as never,
    );
    return { service, manager, documents, linked, reader, audit };
}

const texts = (linked: { recordWithin: jest.Mock }) => linked.recordWithin.mock.calls.map((c) => JSON.stringify(c[1]));

beforeEach(() => jest.clearAllMocks());

describe('paperSign with allSteps (Selesaikan dengan form ber-TTD)', () => {
    it('takes the signed form from the chat, records every open signature as paper, and never refuses an older QR', async () => {
        const { service, documents, linked, audit } = setup([ctx('MANAGER', { manager: false, gm: false }), ctx('GM', { manager: true, gm: false }, 4)]);

        const result = await service.paperSign(IT, TID, undefined, { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf', qr: 'T-1/v1', allSteps: true, reason: 'GM TTD di form lama' });

        expect(result).toEqual({ version: 5, signed: 2 });
        expect(helper.loadChatAttachment).toHaveBeenCalledWith(expect.anything(), TID, MID, '/uploads/tickets/t/form.pdf', expect.objectContaining({ maxBytes: 10 * 1024 * 1024 }));
        expect(documents.bump).toHaveBeenNthCalledWith(1, 'flow-1', 'IMP', expect.stringContaining('Budi Atasan'), 'it-1', expect.anything());
        expect(documents.bump).toHaveBeenNthCalledWith(2, 'flow-1', 'IMP', expect.stringContaining('Maria GM'), 'it-1', expect.anything());
        expect(documents.attachScan).toHaveBeenCalledWith('flow-1', 4, 'request-scans/copied-1.pdf', expect.anything());
        const chat = texts(linked).join('\n');
        expect(chat).toContain('VPN Ive TTD.pdf dari chat (Ive)');
        expect(chat).toContain('QR dokumen v1, terbaru v3');
        expect(chat).toContain('catatan: GM TTD di form lama');
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ newValue: expect.objectContaining({ qrNote: 'QR dokumen v1, terbaru v3', source: { messageId: MID, attachmentPath: '/uploads/tickets/t/form.pdf' } }) }));
    });

    it('accepts an upload with no QR at all and signs only what is still open', async () => {
        const { service, documents, linked } = setup([ctx('GM', { manager: true, gm: false })]);
        const file = { originalname: 'scan.pdf', size: 1000, buffer: Buffer.from('%PDF-1.4 test'), filename: 'up-1.pdf' } as Express.Multer.File;

        await expect(service.paperSign(IT, TID, file, { allSteps: true })).resolves.toEqual({ version: 4, signed: 1 });
        expect(documents.attachScan).toHaveBeenCalledWith('flow-1', 4, 'request-scans/up-1.pdf', expect.anything());
        expect(texts(linked).join()).toContain('QR tidak terbaca');
    });

    it('keeps the strict QR check of the single-step import', async () => {
        const file = { originalname: 'scan.pdf', size: 1000, buffer: Buffer.from('%PDF-1.4 test') } as Express.Multer.File;
        await expect(setup([ctx('MANAGER', { manager: false, gm: false })]).service.paperSign(IT, TID, file, { qr: 'T-1/v1' })).rejects.toThrow('Dokumen versi lama (v1)');
        await expect(setup([ctx('MANAGER', { manager: false, gm: false })]).service.paperSign(IT, TID, file, {})).rejects.toThrow(BadRequestException);
    });

    it('refuses staff outside IT before touching the chat file', async () => {
        const { service } = setup([ctx('GM', { manager: true, gm: false })]);
        await expect(service.paperSign({ ...IT, role: UserRole.USER }, TID, undefined, { messageId: MID, attachmentPath: '/uploads/x.pdf', allSteps: true }))
            .rejects.toThrow('Hanya tim IT');
        expect(helper.loadChatAttachment).not.toHaveBeenCalled();
    });
});

describe('paperQrNote', () => {
    it('says what the QR shows', () => {
        expect(paperQrNote('', 'T-1/v3')).toBe('QR tidak terbaca');
        expect(paperQrNote('T-1/v3', 'T-1/v3')).toBe('QR cocok');
        expect(paperQrNote('T-1/v2', 'T-1/v3')).toBe('QR dokumen v2, terbaru v3');
        expect(paperQrNote('hello', 'T-1/v3')).toBe('QR bukan dari dokumen ini');
    });
});

describe('PaperSignDto', () => {
    it('reads multipart text: allSteps "true", qr optional, ids checked', async () => {
        const ok = plainToInstance(PaperSignDto, { allSteps: 'true', messageId: MID, attachmentPath: '/uploads/tickets/t/a.pdf' });
        expect(await validate(ok)).toHaveLength(0);
        expect(ok.allSteps).toBe(true);
        expect(await validate(plainToInstance(PaperSignDto, { messageId: 'nope' }))).not.toHaveLength(0);
    });
});

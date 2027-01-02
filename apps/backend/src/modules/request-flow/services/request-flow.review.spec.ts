import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { promises as fs } from 'fs';
import { join } from 'path';
import { UserRole } from '../../users/enums/user-role.enum';
import { ApproveDto } from '../dto/approve.dto';
import type { ReviewDto } from '../dto/review.dto';
import { RequestFlow } from '../entities/request-flow.entity';
import type { FlowContext } from './request-flow-reader';
import { RequestFlowReviewService, scanFileFilter, staleScanMessage, type FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';

const IT: FlowActor = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'RM Bagastyo' };
const MGR: FlowActor = { userId: 'mgr-1', role: UserRole.MANAGER, siteId: 'site-1', fullName: 'Pak Manager' };
const SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';
const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const TICKET = { id: TID, ticketNumber: '221126-QC-0035', siteId: 'site-1' };

function context(over: Omit<Partial<FlowContext>, 'flow'> & { flow?: Partial<RequestFlow> } = {}, kind: 'HARDWARE' | 'EFORM' = 'EFORM'): FlowContext {
    const { flow, ...rest } = over;
    return {
        flow: { id: 'flow-1', ticketId: TID, kind, route: null, managerId: null, gmId: null, hardwareSource: null, documentVersion: 1, returnedReason: null, reviewedById: 'it-1', ...flow } as RequestFlow,
        ticket: TICKET as never,
        kind,
        requesterId: 'req-1',
        requesterName: 'Leony',
        number: 'F/ICT/04/0120',
        hardware: kind === 'HARDWARE' ? ({ id: 'hr-1', requestNumber: 'HR-2026-0042', status: 'SUBMITTED' } as never) : null,
        eform: kind === 'EFORM' ? ({ id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_REVIEW } as never) : null,
        signed: { manager: false, gm: false },
        phase: 'review',
        step: null,
        approverId: null,
        ...rest,
    };
}

function setup(ctx: FlowContext) {
    const manager = {
        save: jest.fn(async (_e: unknown, v: unknown) => v),
        create: jest.fn((_e: unknown, v: unknown) => v),
        update: jest.fn(async () => undefined),
        delete: jest.fn(async () => undefined),
        findOne: jest.fn(async (): Promise<unknown> => null),
        find: jest.fn(async (): Promise<unknown[]> => []),
    };
    const dataSource = {
        transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)),
        manager: { findOne: jest.fn(async () => null), find: jest.fn(async () => []) },
    };
    const reader = { load: jest.fn(async () => ctx) };
    const hardware = {
        reviewWith: jest.fn(async () => ({})),
        approveAndStartWith: jest.fn(async () => ({})),
        rejectWith: jest.fn(async () => ({})),
        cancelWith: jest.fn(async () => ({ saved: {}, announce: jest.fn() })),
    };
    const documents = { bump: jest.fn(async () => 2), attachScan: jest.fn(async () => undefined) };
    const linked = { record: jest.fn(async () => undefined), recordWithin: jest.fn(async () => async () => undefined) };
    const notifier = { askApprover: jest.fn(async () => undefined), tellRequester: jest.fn(async () => undefined), tellUser: jest.fn(async () => undefined) };
    const emitter = { emit: jest.fn() };
    const userRepo = {
        exists: jest.fn(async () => true),
        findOne: jest.fn(async () => ({ id: 'mgr-1', fullName: 'Pak Manager' })),
    };
    const stepper = new RequestFlowStepper(hardware as never, documents as never, linked as never);
    const service = new RequestFlowReviewService(
        dataSource as never, reader as never, stepper, documents as never, notifier as never, hardware as never, emitter as never, userRepo as never,
    );
    return { service, manager, dataSource, hardware, documents, linked, notifier, emitter, userRepo };
}

const pdfFile = (): Express.Multer.File =>
    ({ originalname: 'scan.pdf', size: 1000, buffer: Buffer.from('%PDF-1.4 test') } as Express.Multer.File);

describe('RequestFlowReviewService.review', () => {
    it('review with route NONE and IT_STOCK sends hardware straight to installation with items arrived', async () => {
        const { service, hardware, notifier } = setup(context({}, 'HARDWARE'));
        const dto: ReviewDto = { route: 'NONE', hardwareSource: 'IT_STOCK' };

        await service.review(IT, TID, dto);

        expect(hardware.reviewWith).toHaveBeenCalledWith(expect.anything(), 'it-1', 'hr-1');
        expect(hardware.approveAndStartWith).toHaveBeenCalledWith(expect.anything(), 'it-1', 'hr-1', { fromStock: true });
        expect(notifier.askApprover).not.toHaveBeenCalled();
    });

    it('review MANAGER_GM on eform sets current approver to manager and requiresGm', async () => {
        const { service, manager, notifier } = setup(context());

        await service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' });

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, {
            status: EFormStatus.PENDING_MANAGER, currentApproverId: 'mgr-1', requiresGm: true, gmApproverId: 'gm-1',
        });
        expect(manager.save).toHaveBeenCalledWith(EFormApproval, expect.objectContaining({ approverId: 'mgr-1', role: 'MANAGER', sequence: 2, action: 'PENDING' }));
        expect(notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'MANAGER', 'mgr-1');
    });

    it('bumps a GEN revision labelled with the route and source', async () => {
        const { service, documents } = setup(context({}, 'HARDWARE'));
        await service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1', hardwareSource: 'ANNUAL_BUDGET' });
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'GEN', 'Ditinjau IT: Atasan langsung saja · Budget Tahunan', 'it-1', expect.anything());
    });

    it('cannot change MANAGER to NONE after the manager signed', async () => {
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1', returnedReason: 'ubah' }, signed: { manager: true, gm: false } });
        const { service } = setup(ctx);
        await expect(service.review(IT, TID, { route: 'NONE' })).rejects.toThrow(BadRequestException);
    });

    it('refuses staff outside IT', async () => {
        const { service } = setup(context());
        await expect(service.review({ ...IT, role: UserRole.USER }, TID, { route: 'NONE' })).rejects.toThrow(ForbiddenException);
    });

    it('requires a source for hardware and an approver for a route', async () => {
        await expect(setup(context({}, 'HARDWARE')).service.review(IT, TID, { route: 'NONE' })).rejects.toThrow('Pilih sumber barang');
        await expect(setup(context()).service.review(IT, TID, { route: 'MANAGER' })).rejects.toThrow('Pilih atasan penyetuju');
        await expect(setup(context()).service.review(IT, TID, { route: 'MANAGER', managerId: 'req-1' })).rejects.toThrow('Atasan tidak boleh pemohon sendiri');
    });
});

describe('RequestFlowReviewService.review: two different signers', () => {
    it('the manager and the GM cannot be the same person (one person would sign both steps)', async () => {
        await expect(setup(context()).service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'mgr-1' }))
            .rejects.toThrow('Atasan dan GM harus orang yang berbeda');
    });

    it('the same person is fine on a route with no GM step', async () => {
        await expect(setup(context()).service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1', gmId: 'mgr-1' })).resolves.toBeDefined();
    });
});

describe('RequestFlowReviewService: the ticket moves in the same transaction as the request', () => {
    const inTransaction = (linked: { recordWithin: jest.Mock; record: jest.Mock }) => ({ within: linked.recordWithin.mock.calls.length, after: linked.record.mock.calls.length });

    it('the review by IT records the ticket step inside the transaction, so a failure rolls the review back', async () => {
        const { service, linked } = setup(context());
        await service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1' });
        expect(inTransaction(linked)).toEqual({ within: 1, after: 0 });
    });

    it('a failing ticket step fails the review instead of leaving a half-done request', async () => {
        const { service, linked } = setup(context());
        linked.recordWithin.mockRejectedValueOnce(new Error('Status tiket berubah'));
        await expect(service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1' })).rejects.toThrow('Status tiket berubah');
    });

    it('the signature of an approver records the ticket step inside the transaction', async () => {
        const { service, linked } = setup(context({ flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }));
        await service.decide({ ...IT, userId: 'mgr-1', role: UserRole.MANAGER }, TID, { decision: 'APPROVE', signatureData: 'data:image/png;base64,AAAA' } as never);
        expect(inTransaction(linked)).toEqual({ within: 1, after: 0 });
    });

    it('sending a request back to IT records the ticket step inside the transaction', async () => {
        const { service, linked } = setup(context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }));
        await service.decide({ ...IT, userId: 'mgr-1', role: UserRole.MANAGER }, TID, { decision: 'RETURN', note: 'Ganti barang' } as never);
        expect(inTransaction(linked)).toEqual({ within: 1, after: 0 });
    });
});

describe('RequestFlowReviewService.decide', () => {
    const approving = () => context({
        flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
    });

    it('only the current approver can decide', async () => {
        const { service } = setup(approving());
        await expect(service.decide({ ...MGR, userId: 'someone-else' }, TID, { decision: 'APPROVE', signatureData: SIGNATURE }))
            .rejects.toThrow(ForbiddenException);
    });

    it('RETURN sends it back to review and keeps the manager signature', async () => {
        const ctx = approving();
        const { service, manager, notifier } = setup(ctx);

        await service.decide(MGR, TID, { decision: 'RETURN', note: 'Ganti barangnya' });

        expect(ctx.flow.returnedReason).toBe('Ganti barangnya');
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, { status: EFormStatus.PENDING_REVIEW, currentApproverId: null });
        expect(manager.delete).not.toHaveBeenCalledWith(EFormSignature, expect.anything());
        expect(manager.delete).toHaveBeenCalledTimes(1);
        expect(notifier.tellUser).toHaveBeenCalledWith(expect.anything(), 'it-1', expect.any(String), expect.stringContaining('Ganti barangnya'));
    });

    it('REJECT requires a note of at least 5 characters', async () => {
        const { service } = setup(approving());
        await expect(service.decide(MGR, TID, { decision: 'REJECT', note: 'no' })).rejects.toThrow(BadRequestException);

        const errors = await validate(plainToInstance(ApproveDto, { decision: 'REJECT', note: 'no' }));
        expect(errors.map((e) => e.property)).toEqual(['note']);
        expect(await validate(plainToInstance(ApproveDto, { decision: 'REJECT', note: 'Tidak sesuai' }))).toHaveLength(0);
    });

    it('REJECT transitions the linked ticket to CANCELLED in the same transaction', async () => {
        const { service, linked, documents, emitter } = setup(approving());
        await service.decide(MGR, TID, { decision: 'REJECT', note: 'Anggaran tidak disetujui' });
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Ditolak'), 'mgr-1', expect.anything());
        expect(linked.recordWithin).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            actorId: 'mgr-1',
            target: TicketStatus.CANCELLED,
            event: expect.objectContaining({
                reason: 'Anggaran tidak disetujui',
                eformRequest: expect.objectContaining({ phase: 'REJECTED' }),
            }),
        }));
        expect(emitter.emit).toHaveBeenCalledWith('eform.rejected', expect.objectContaining({ userId: 'mgr-1' }));
    });

    it('APPROVE needs a PNG signature and advances to the GM', async () => {
        expect((await validate(plainToInstance(ApproveDto, { decision: 'APPROVE' }))).map((e) => e.property)).toEqual(['signatureData']);

        const { service, manager, documents, notifier } = setup(approving());
        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });

        expect(manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({ signerRole: 'MANAGER', signerId: 'mgr-1' }));
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', expect.stringContaining('TTD Atasan'), 'mgr-1', expect.anything());
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-1' }));
        expect(notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'GM', 'gm-1');
    });

    it('the last approval sends an e-form to ICT', async () => {
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' });
        const { service, manager } = setup(ctx);
        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.PENDING_ICT, currentApproverId: null }));
    });

    it('the last approval of hardware from stock starts installation', async () => {
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1', hardwareSource: 'IT_STOCK' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }, 'HARDWARE');
        const { service, hardware } = setup(ctx);
        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });
        expect(hardware.approveAndStartWith).toHaveBeenCalledWith(expect.anything(), 'mgr-1', 'hr-1', { fromStock: true });
    });
});

describe('RequestFlowReviewService.paperSign', () => {
    const waiting = () => context({
        flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', documentVersion: 3 }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
    });

    it('rejects a scan whose QR is not the latest version', async () => {
        const { service, documents } = setup(waiting());
        await expect(service.paperSign(IT, TID, pdfFile(), '221126-QC-0035/v1')).rejects.toThrow(
            new ConflictException('Dokumen versi lama (v1). Unduh versi terbaru (v3) lalu minta tanda tangan ulang.'),
        );
        expect(documents.bump).not.toHaveBeenCalled();
        expect(staleScanMessage('X/v1', 3)).toBe('Dokumen versi lama (v1). Unduh versi terbaru (v3) lalu minta tanda tangan ulang.');
    });

    it('accepts a scan for the latest version and advances to the GM step with null signatureData (Bug 2)', async () => {
        const { service, manager, documents } = setup(waiting());
        const file = { ...pdfFile(), filename: '0b6d3c4e-1111-4222-8333-444455556666.pdf' };

        await expect(service.paperSign(IT, TID, file, '221126-QC-0035/v3')).resolves.toEqual({ version: 2, signed: 1 });

        expect(manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({
            signerRole: 'MANAGER',
            signatureData: null,
            how: 'paper',
        }));
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'IMP', expect.stringContaining('Impor scan TTD basah'), 'it-1', expect.anything());
        expect(documents.attachScan).toHaveBeenCalledWith('flow-1', 2, 'request-scans/0b6d3c4e-1111-4222-8333-444455556666.pdf', expect.anything());
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-1' }));
        expect(manager.update).toHaveBeenCalledWith(EFormApproval, expect.anything(), expect.objectContaining({ action: 'APPROVED', notes: 'Tanda tangan kertas' }));
    });

    it('rejects a file that is not a real PDF/JPG/PNG', async () => {
        const { service } = setup(waiting());
        const fake = { originalname: 'scan.pdf', size: 10, buffer: Buffer.from('MZ not a pdf') } as Express.Multer.File;
        await expect(service.paperSign(IT, TID, fake, '221126-QC-0035/v3')).rejects.toThrow(BadRequestException);
        await expect(service.paperSign(IT, TID, undefined, 'x')).rejects.toThrow(BadRequestException);
    });
});

describe('RequestFlowReviewService.remind', () => {
    const waiting = () => context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' });

    it('remind is limited to once per hour', async () => {
        const { service, manager, notifier } = setup(waiting());

        await service.remind(IT, TID);
        expect(notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'MANAGER', 'mgr-1', true);
        // The marker is written in the same transaction as the decision to notify.
        expect(manager.save).toHaveBeenCalledWith(TicketMessage, expect.objectContaining({ isSystemMessage: true, content: expect.stringContaining('System: Pengingat') }));

        manager.findOne.mockResolvedValueOnce({ id: 'msg-1' } as never);
        await expect(service.remind(IT, TID)).rejects.toThrow(new ConflictException('Pengingat sudah dikirim kurang dari 1 jam lalu'));
        expect(notifier.askApprover).toHaveBeenCalledTimes(1);
    });
});

describe('re-review after a return', () => {
    it('repeating the same route after the manager signed and the GM returned it goes back to the GM step', async () => {
        const ctx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', returnedReason: 'Ganti barang' },
            signed: { manager: true, gm: false },
        });
        const { service, manager, notifier } = setup(ctx);

        await service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' });

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-1' }));
        expect(notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'GM', 'gm-1');
    });

    it('refuses changing the manager who already signed (or the GM who did)', async () => {
        const signedManager = context({ flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', returnedReason: 'x' }, signed: { manager: true, gm: false } });
        await expect(setup(signedManager).service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-2', gmId: 'gm-1' }))
            .rejects.toThrow('Atasan sudah menandatangani');
        const signedGm = context({ flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', returnedReason: 'x' }, signed: { manager: true, gm: true } });
        await expect(setup(signedGm).service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-2' }))
            .rejects.toThrow('GM sudah menandatangani');
    });
});

describe('processor roles', () => {
    it('AGENT can review; AGENT_ORACLE cannot', async () => {
        await expect(setup(context()).service.review({ ...IT, role: UserRole.AGENT }, TID, { route: 'NONE' })).resolves.toBeDefined();
        await expect(setup(context()).service.review({ ...IT, role: UserRole.AGENT_ORACLE }, TID, { route: 'NONE' })).rejects.toThrow(ForbiddenException);
    });

    it('rejects an id that is not a UUID with 400', async () => {
        await expect(setup(context()).service.review(IT, 'not-a-uuid', { route: 'NONE' })).rejects.toThrow(BadRequestException);
        await expect(setup(context()).service.paperSign(IT, 'not-a-uuid', pdfFile(), 'x/v1')).rejects.toThrow('ID tiket tidak valid');
    });
});

describe('scan storage', () => {
    const SCAN_NAME = '0b6d3c4e-1111-4222-8333-4444555566ab';
    const scanDir = join(process.cwd(), 'uploads', 'request-scans');
    const stored = async (ext: string) => {
        await fs.mkdir(scanDir, { recursive: true });
        const path = join(scanDir, `${SCAN_NAME}${ext}`);
        await fs.writeFile(path, 'x');
        return path;
    };
    const exists = (path: string) => fs.access(path).then(() => true, () => false);

    it('the multer filter refuses everything but pdf/jpg/jpeg/png, case-insensitively', () => {
        const accepts = (name: string) => { let ok = false; scanFileFilter(null, { originalname: name }, (_e, accept) => { ok = accept; }); return ok; };
        expect(['a.PDF', 'a.jpg', 'a.JPEG', 'a.Png'].map(accepts)).toEqual([true, true, true, true]);
        expect(['x.exe', 'x.pdf.exe', 'x', 'x.svg'].map(accepts)).toEqual([false, false, false, false]);
    });

    it('a refused upload with a disallowed extension leaves no file behind', async () => {
        const path = await stored('.exe');
        const { service } = setup(context());
        const file = { originalname: 'x.exe', size: 5, buffer: Buffer.from('MZ'), filename: `${SCAN_NAME}.exe`, path } as Express.Multer.File;
        await expect(service.paperSign(IT, TID, file, 'x/v1')).rejects.toThrow(BadRequestException);
        expect(await exists(path)).toBe(false);
    });

    it('a valid file with a stale QR is a 409 and leaves no file behind', async () => {
        const path = await stored('.pdf');
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1', documentVersion: 3 }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' });
        const { service } = setup(ctx);
        const file = { ...pdfFile(), filename: `${SCAN_NAME}.pdf`, path } as Express.Multer.File;
        await expect(service.paperSign(IT, TID, file, `${TICKET.ticketNumber}/v1`)).rejects.toThrow(ConflictException);
        expect(await exists(path)).toBe(false);
    });

    it('an unparsable QR gets its own message', async () => {
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' });
        await expect(setup(ctx).service.paperSign(IT, TID, pdfFile(), 'hello')).rejects.toThrow('QR tidak valid. Pastikan Anda mengunggah dokumen hasil unduhan iDesk.');
    });
});

describe('a request ticket stays IN_PROGRESS through the flow (no WAITING_VENDOR hold)', () => {
    const lastTarget = (linked: { recordWithin: jest.Mock }) => (linked.recordWithin.mock.calls.at(-1)![1] as { target?: TicketStatus }).target;

    it.each([
        ['MANAGER route', {}, 'EFORM', { route: 'MANAGER', managerId: 'mgr-1' }],
        ['NONE + purchase', {}, 'HARDWARE', { route: 'NONE', hardwareSource: 'NON_BUDGET' }],
        ['NONE + IT stock', {}, 'HARDWARE', { route: 'NONE', hardwareSource: 'IT_STOCK' }],
        ['NONE e-form', {}, 'EFORM', { route: 'NONE' }],
    ] as const)('review (%s) targets IN_PROGRESS', async (_label, over, kind, dto) => {
        const { service, linked } = setup(kind === 'HARDWARE' ? context(over, 'HARDWARE') : context(over));
        await service.review(IT, TID, dto as never);
        expect(lastTarget(linked)).toBe(TicketStatus.IN_PROGRESS);
    });

    it('every signature targets IN_PROGRESS, including a first of two on MANAGER_GM (B1: was WAITING_VENDOR → 409)', async () => {
        const hw = setup(context({ flow: { route: 'MANAGER', managerId: 'mgr-1', hardwareSource: 'NON_BUDGET' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }, 'HARDWARE'));
        await hw.service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });
        expect(lastTarget(hw.linked)).toBe(TicketStatus.IN_PROGRESS);

        const gm = setup(context({ flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }));
        await gm.service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });
        expect(lastTarget(gm.linked)).toBe(TicketStatus.IN_PROGRESS);
    });

    it('returning to IT targets IN_PROGRESS', async () => {
        const { service, linked } = setup(context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' }));
        await service.decide(MGR, TID, { decision: 'RETURN', note: 'Ganti barangnya' });
        expect(lastTarget(linked)).toBe(TicketStatus.IN_PROGRESS);
    });
});

describe('RequestFlowReviewService.rejectByIt', () => {
    it('IT refuses a request in review with a reason; hardware is rejected and the final document locks', async () => {
        const { service, hardware, documents, emitter } = setup(context({}, 'HARDWARE'));
        await service.rejectByIt(IT, TID, 'Barang tidak sesuai kebijakan');
        expect(hardware.rejectWith).toHaveBeenCalledWith(expect.anything(), 'it-1', 'hr-1', { reason: 'Barang tidak sesuai kebijakan' });
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Ditolak'), 'it-1', expect.anything());
        expect(emitter.emit).toHaveBeenCalled();
    });

    it('an e-form in review becomes REJECTED', async () => {
        const { service, manager } = setup(context({}, 'EFORM'));
        await service.rejectByIt(IT, TID, 'Akses tidak diperlukan');
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.REJECTED, rejectionReason: 'Akses tidak diperlukan' }));
    });

    it('needs a reason of 5+ characters, IT, and a request that is still in review', async () => {
        await expect(setup(context({}, 'EFORM')).service.rejectByIt(IT, TID, 'no')).rejects.toBeInstanceOf(BadRequestException);
        await expect(setup(context({}, 'EFORM')).service.rejectByIt({ ...IT, role: UserRole.USER }, TID, 'Alasan jelas')).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context({ phase: 'approval' }, 'EFORM')).service.rejectByIt(IT, TID, 'Alasan jelas')).rejects.toBeInstanceOf(ConflictException);
    });
});

describe('RequestFlowReviewService.cancel', () => {
    const REQ: FlowActor = { userId: 'req-1', role: UserRole.USER, siteId: 'site-9', fullName: 'Leony' };

    it('the requester withdraws a request that is still in review or waiting for a signature', async () => {
        for (const phase of ['review', 'approval'] as const) {
            const { service, hardware, documents, linked } = setup(context({ phase }, 'HARDWARE'));
            await service.cancel(REQ, TID);
            expect(hardware.cancelWith).toHaveBeenCalledWith(expect.anything(), { id: 'req-1', role: 'USER' }, 'hr-1', { allowed: [RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW] });
            expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Dibatalkan'), 'req-1', expect.anything());
            expect(linked.recordWithin).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ target: 'CANCELLED' }));
        }
    });

    it('an e-form is set to CANCELLED', async () => {
        const { service, manager } = setup(context({ phase: 'review' }, 'EFORM'));
        await service.cancel(REQ, TID);
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({ status: EFormStatus.CANCELLED }));
    });

    it('an access given earlier stays watched after its request is cancelled, on the date that was given', async () => {
        const base = context({ phase: 'other' }, 'EFORM');
        const formData = { alasan: 'WFH', sampaiTanggal: '2027-12-31', givenEndDate: '2027-06-30' };
        const cancel = async (labels: string[], credential: unknown = null) => {
            const made = setup({ ...base, eform: { ...base.eform!, status: EFormStatus.AWAITING_SIGNED_UPLOAD, formData } as never });
            made.manager.find.mockResolvedValue(labels.map((label) => ({ label })));
            made.manager.findOne.mockResolvedValue(credential);
            await made.service.cancel(IT, TID);
            expect(made.manager.delete).not.toHaveBeenCalled();
            return (made.manager.update.mock.calls as any[]).find(([entity]) => entity === EFormRequest)[2];
        };
        const granted = ['Dibuat dari pengajuan', 'Form valid & akses diberikan — Bagas'];
        expect((await cancel(granted)).formData).toEqual({ ...formData, accessKeptOnClosure: true });
        expect((await cancel(granted, { accessExpiresAt: new Date('2027-05-31T00:00:00+07:00') })).formData).toMatchObject({ accessKeptOnClosure: true, givenEndDate: '2027-05-31' });
        expect(await cancel(['Dibuat dari pengajuan'])).not.toHaveProperty('formData');
    });

    it('the requester cannot withdraw once IT is processing it; IT still can before the install', async () => {
        await expect(setup(context({ phase: 'other' }, 'HARDWARE')).service.cancel(REQ, TID)).rejects.toBeInstanceOf(ConflictException);
        const { service, hardware } = setup(context({ phase: 'other' }, 'HARDWARE'));
        await service.cancel(IT, TID);
        expect(hardware.cancelWith).toHaveBeenCalledWith(expect.anything(), { id: 'it-1', role: 'ICT_STAFF' }, 'hr-1', { allowed: expect.arrayContaining([RequestStatus.PROCUREMENT, RequestStatus.INSTALLATION]) });
    });

    it.each([EFormStatus.CONFIRMED, EFormStatus.REJECTED, EFormStatus.CANCELLED])('an e-form that is already %s cannot be cancelled again (no overwritten status, no second FIN revision)', async (status) => {
        const base = context({ phase: 'other' }, 'EFORM');
        const { service, manager, documents } = setup({ ...base, eform: { ...base.eform!, status } as never });
        await expect(service.cancel(IT, TID)).rejects.toBeInstanceOf(ConflictException);
        expect(manager.update).not.toHaveBeenCalled();
        expect(documents.bump).not.toHaveBeenCalled();
    });

    it('someone who is not the requester or IT is refused', async () => {
        await expect(setup(context({ phase: 'review' }, 'EFORM')).service.cancel({ ...REQ, userId: 'other' }, TID)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets a cross-site AGENT requester withdraw their own request', async () => {
        const { service, hardware } = setup(context({ phase: 'review' }, 'HARDWARE'));
        await service.cancel({ userId: 'req-1', role: UserRole.AGENT, siteId: 'site-9', fullName: 'Leony' }, TID);
        expect(hardware.cancelWith).toHaveBeenCalledWith(expect.anything(), { id: 'req-1', role: 'USER' }, 'hr-1', { allowed: [RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW] });
    });
});

describe('RequestFlowReviewService.decide with saved signature and audit (Bug 4)', () => {
    it('copies saved PNG snapshot, records signatureSource=saved in chat & audits IP + source', async () => {
        const ctx = context({ flow: { route: 'MANAGER', managerId: 'mgr-1' }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1' });
        const { service, manager, dataSource, documents, notifier, hardware, emitter, userRepo, linked } = setup(ctx);
        const userSignatures = {
            prepareSigningSnapshot: jest.fn(async () => ({ signatureData: SIGNATURE, source: 'saved' as const, shouldSaveForNext: false })),
            commitSavedSignatureIfRequested: jest.fn(async () => false),
        };
        const audit = { logAsync: jest.fn() };
        const stepper = new RequestFlowStepper(hardware as never, documents as never, linked as never);
        const svc = new RequestFlowReviewService(
            dataSource as never, { load: jest.fn(async () => ctx) } as never, stepper, documents as never,
            notifier as never, hardware as never, emitter as never, userRepo as never, userSignatures as never, audit as never,
        );
        const req = { ip: '192.168.1.50' } as any;

        await svc.decide(MGR, TID, { decision: 'APPROVE', useSavedSignature: true, signatureSource: 'saved' }, req);

        expect(userSignatures.prepareSigningSnapshot).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'mgr-1',
            useSavedSignature: true,
        }));
        expect(manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({
            signatureData: SIGNATURE,
            how: 'digital',
            signerRole: 'MANAGER',
        }));
        expect(linked.recordWithin).toHaveBeenCalledWith(manager, expect.objectContaining({
            event: expect.objectContaining({ signatureSource: 'saved' }),
        }));
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'mgr-1',
            request: req,
            newValue: expect.objectContaining({ signatureSource: 'saved', savedForNext: false }),
        }));
    });
});

describe('RequestFlowReviewService.decide missing GM guard (#10)', () => {
    it('returns an e-form to PENDING_REVIEW instead of writing PENDING_GM with currentApproverId NULL when gmId is missing', async () => {
        const ctx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: null },
            eform: { id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_MANAGER, requiresGm: true, gmApproverId: null } as never,
            phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
        });
        const { service, manager } = setup(ctx);

        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.PENDING_REVIEW,
            currentApproverId: null,
        }));
        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow-1' }, { gmId: null, returnedReason: 'Pilih GM penyetuju' });
    });

    it('returns an e-form to PENDING_REVIEW when gmId became inactive before manager signed (#10)', async () => {
        const ctx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-dead' },
            eform: { id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_MANAGER, requiresGm: true, gmApproverId: 'gm-dead' } as never,
            phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
        });
        const { service, manager } = setup(ctx);
        manager.findOne.mockResolvedValue({ id: 'gm-dead', isActive: false } as never);

        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.PENDING_REVIEW,
            currentApproverId: null,
            gmApproverId: null,
        }));
        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow-1' }, { gmId: null, returnedReason: 'Pilih GM penyetuju' });
    });

    it('redirects hardware MANAGER_GM back to ICT review when gmId became inactive without notifying dead GM or claiming approved (#10)', async () => {
        const ctx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-dead', hardwareSource: 'NON_BUDGET' },
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', status: RequestStatus.UNDER_REVIEW } as never,
            phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
        }, 'HARDWARE');
        const { service, manager, notifier, hardware } = setup(ctx);
        manager.findOne.mockResolvedValue({ id: 'gm-dead', isActive: false } as never);

        await service.decide(MGR, TID, { decision: 'APPROVE', signatureData: SIGNATURE });

        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow-1' }, { gmId: null, returnedReason: 'Pilih GM penyetuju' });
        expect(hardware.approveAndStartWith).not.toHaveBeenCalled();
        expect(notifier.askApprover).not.toHaveBeenCalled();
        expect(notifier.tellRequester).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('disetujui'));
        expect(notifier.tellUser).toHaveBeenCalledWith(expect.anything(), 'it-1', 'Permintaan dikembalikan ke IT', expect.stringContaining('Pilih GM penyetuju'));
    });

    it('redirects paperSign on hardware MANAGER_GM when gmId is inactive and lets ICT recover via review -> new active GM or drop GM', async () => {
        const broken = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-dead', hardwareSource: 'NON_BUDGET' },
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', status: RequestStatus.UNDER_REVIEW } as never,
            phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
        }, 'HARDWARE');
        const paper = setup(broken);
        paper.manager.findOne.mockResolvedValue({ id: 'gm-dead', isActive: false } as never);
        await paper.service.paperSign(IT, TID, pdfFile(), `${TICKET.ticketNumber}/v1`);
        expect(paper.notifier.askApprover).not.toHaveBeenCalled();
        expect(paper.notifier.tellRequester).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('disetujui'));
        expect(paper.notifier.tellUser).toHaveBeenCalledWith(expect.anything(), 'it-1', 'Permintaan dikembalikan ke IT', expect.stringContaining('Pilih GM penyetuju'));

        const reviewCtx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: 'Pilih GM penyetuju' },
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', status: RequestStatus.UNDER_REVIEW } as never,
            signed: { manager: true, gm: false },
            phase: 'review', step: null, approverId: null,
        }, 'HARDWARE');
        const assignGm = setup(reviewCtx);
        await assignGm.service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-active', hardwareSource: 'NON_BUDGET' });
        expect(assignGm.notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'GM', 'gm-active');

        const dropGm = setup(reviewCtx);
        await dropGm.service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1', hardwareSource: 'NON_BUDGET' });
        expect(dropGm.hardware.approveAndStartWith).toHaveBeenCalledWith(expect.anything(), 'it-1', 'hr-1', { fromStock: false });
        expect(dropGm.notifier.askApprover).not.toHaveBeenCalled();
    });

    it('syncs eform requiresGm and gmApproverId when re-review drops GM after manager signed (#10)', async () => {
        const ctx = context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: null, returnedReason: 'Pilih GM penyetuju' },
            eform: { id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_REVIEW, requiresGm: true, gmApproverId: 'gm-dead' } as never,
            signed: { manager: true, gm: false },
            phase: 'review', step: null, approverId: null,
        });
        const { service, manager } = setup(ctx);

        await service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1' });

        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, {
            status: EFormStatus.PENDING_ICT, currentApproverId: null, requiresGm: false, gmApproverId: null,
        });
    });

    it('recovers when a manager who already signed later became inactive (assign new active GM OR drop GM) without swapping historical signer or relaxing site check', async () => {
        const signedInactiveMgrCtx = () => context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-dead', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: 'Pilih GM penyetuju' },
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', status: RequestStatus.UNDER_REVIEW } as never,
            signed: { manager: true, gm: false },
            phase: 'review', step: null, approverId: null,
        }, 'HARDWARE');
        const activeIds = new Set(['gm-active']);
        const mockUsers = (repo: { exists: jest.Mock }) => {
            repo.exists.mockImplementation(async ({ where }: { where: { id: string } }) => activeIds.has(where.id));
        };

        // Recovery option 1: keep historical signed manager and assign a new active GM
        const opt1 = setup(signedInactiveMgrCtx());
        mockUsers(opt1.userRepo);
        await opt1.service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-dead', gmId: 'gm-active', hardwareSource: 'NON_BUDGET' });
        expect(opt1.notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'GM', 'gm-active');
        expect(opt1.userRepo.exists).not.toHaveBeenCalledWith({ where: { id: 'mgr-dead', isActive: true } });

        // Recovery option 2: keep historical signed manager and drop unsigned GM step
        const opt2 = setup(signedInactiveMgrCtx());
        mockUsers(opt2.userRepo);
        await opt2.service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-dead', hardwareSource: 'NON_BUDGET' });
        expect(opt2.hardware.approveAndStartWith).toHaveBeenCalledWith(expect.anything(), 'it-1', 'hr-1', { fromStock: false });
        expect(opt2.notifier.askApprover).not.toHaveBeenCalled();

        // Invariants preserved: cannot replace signed historical manager, drop to NONE, use inactive new GM, cross site, or use inactive unsigned manager
        const guards = setup(signedInactiveMgrCtx());
        mockUsers(guards.userRepo);
        await expect(guards.service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'gm-active', gmId: 'mgr-other', hardwareSource: 'NON_BUDGET' }))
            .rejects.toThrow(BadRequestException);
        await expect(guards.service.review(IT, TID, { route: 'NONE', hardwareSource: 'NON_BUDGET' })).rejects.toThrow(BadRequestException);
        await expect(guards.service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-dead', gmId: 'gm-dead', hardwareSource: 'NON_BUDGET' }))
            .rejects.toThrow(BadRequestException);
        await expect(guards.service.review({ ...IT, siteId: 'site-2' }, TID, { route: 'MANAGER', managerId: 'mgr-dead', hardwareSource: 'NON_BUDGET' }))
            .rejects.toThrow(ForbiddenException);

        // Unsigned manager (or after approval reset voids signed.manager -> false) still requires active manager
        const unsignedAfterReset = setup(context({
            flow: { route: 'MANAGER_GM', managerId: 'mgr-dead', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: 'Isian diubah' },
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', status: RequestStatus.UNDER_REVIEW } as never,
            signed: { manager: false, gm: false },
            phase: 'review', step: null, approverId: null,
        }, 'HARDWARE'));
        mockUsers(unsignedAfterReset.userRepo);
        await expect(unsignedAfterReset.service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-dead', hardwareSource: 'NON_BUDGET' }))
            .rejects.toThrow(BadRequestException);
    });
});

describe('review signers: site isolation and snapshot', () => {
    const eformCtx = (flow: Record<string, unknown> = {}) => context({ flow: { route: null, ...flow } }, 'EFORM');
    type Where = { where: { id: string; siteId?: string } };
    const existsBy = (repo: { exists: jest.Mock }, rule: (where: Where['where']) => boolean) => {
        (repo.exists as jest.Mock<Promise<boolean>, [Where]>).mockImplementation(async ({ where }) => rule(where));
    };
    const sameSiteOnly = (repo: { exists: jest.Mock }) => existsBy(repo, (where) => !where.siteId || where.siteId === 'site-1');

    it('accepts an active cross-site manager or GM for E-Form review', async () => {
        const { service, userRepo } = setup(eformCtx());
        existsBy(userRepo, (where) => !(where.id === 'gm-other' && where.siteId === 'site-1'));
        await expect(service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-other' })).resolves.toEqual({ version: 2 });
        expect(userRepo.exists).toHaveBeenCalledWith({ where: { id: 'gm-other', isActive: true } });
        expect(userRepo.exists).not.toHaveBeenCalledWith({ where: { id: 'gm-other', isActive: true, siteId: 'site-1' } });
    });

    it('still refuses a manager or GM that is not of the ticket site for Hardware review', async () => {
        const hwCtx = context({ flow: { route: null } }, 'HARDWARE');
        const { service, userRepo, manager } = setup(hwCtx);
        existsBy(userRepo, (where) => !(where.id === 'gm-other' && where.siteId === 'site-1'));
        await expect(service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-other', hardwareSource: 'NON_BUDGET' }))
            .rejects.toThrow(/site yang sama dengan tiket/);
        expect(manager.save).not.toHaveBeenCalled();
    });

    it('accepts approvers of the ticket site', async () => {
        const { service, userRepo } = setup(eformCtx());
        sameSiteOnly(userRepo);
        await expect(service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' })).resolves.toEqual({ version: 2 });
    });

    it('a registered signer with no job title clears the typed snapshot instead of keeping the old title', async () => {
        const { service, manager, userRepo } = setup(eformCtx({ managerName: 'Pak Hendra', managerJobTitle: 'Direktur Tamu' }));
        sameSiteOnly(userRepo);
        (manager.findOne as jest.Mock).mockImplementation((async (_e: unknown, opts: { where: { id: string } }) => ({ id: opts.where.id, fullName: 'Budi Santoso', jobTitle: null })) as never);
        await service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1' });
        const saved = manager.save.mock.calls.find(([, v]) => (v as { managerName?: string }).managerName !== undefined)?.[1] as Record<string, unknown>;
        expect(saved).toMatchObject({ managerId: 'mgr-1', managerName: 'Budi Santoso', managerJobTitle: null });
    });

    it('keeps the job title the requester typed when IT keeps the same signers', async () => {
        const { service, manager, userRepo } = setup(eformCtx({ route: null, managerId: 'mgr-1', managerName: 'Budi Santoso', managerJobTitle: 'Section Head QC', gmId: 'gm-1', gmName: 'Sari Dewi', gmJobTitle: 'GM Plant' }));
        sameSiteOnly(userRepo);
        (manager.findOne as jest.Mock).mockImplementation((async (_e: unknown, opts: { where: { id: string } }) => ({ id: opts.where.id, fullName: opts.where.id === 'gm-1' ? 'Sari Dewi' : 'Budi Santoso', jobTitle: 'OPERATIONAL SUPPORT' })) as never);
        await service.review(IT, TID, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1' });
        const saved = manager.save.mock.calls.find(([, v]) => (v as { route?: string }).route === 'MANAGER_GM')?.[1] as Record<string, unknown>;
        expect(saved).toMatchObject({ managerJobTitle: 'Section Head QC', gmJobTitle: 'GM Plant' });
    });

    it('prints the account job title when IT swaps in another signer', async () => {
        const { service, manager, userRepo } = setup(eformCtx({ route: null, managerId: 'mgr-old', managerName: 'Lama', managerJobTitle: 'Judul ketikan' }));
        sameSiteOnly(userRepo);
        (manager.findOne as jest.Mock).mockImplementation((async (_e: unknown, opts: { where: { id: string } }) => ({ id: opts.where.id, fullName: 'Budi Santoso', jobTitle: 'Kepala QC' })) as never);
        await service.review(IT, TID, { route: 'MANAGER', managerId: 'mgr-1' });
        const saved = manager.save.mock.calls.find(([, v]) => (v as { route?: string }).route === 'MANAGER')?.[1] as Record<string, unknown>;
        expect(saved).toMatchObject({ managerId: 'mgr-1', managerName: 'Budi Santoso', managerJobTitle: 'Kepala QC' });
    });

    it('route NONE clears the manager id and the typed manager snapshot', async () => {
        const { service, manager } = setup(eformCtx({ route: null, managerId: 'mgr-1', managerName: 'Pak Hendra', managerJobTitle: 'Direktur Tamu' }));
        await service.review(IT, TID, { route: 'NONE' });
        const saved = manager.save.mock.calls.find(([, v]) => (v as { route?: string }).route === 'NONE')?.[1] as Record<string, unknown>;
        expect(saved).toMatchObject({ route: 'NONE', managerId: null, managerName: null, managerJobTitle: null, gmId: null, gmName: null });
    });
});

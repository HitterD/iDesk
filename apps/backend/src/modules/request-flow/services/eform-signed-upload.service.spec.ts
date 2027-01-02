import {
    BadRequestException, ConflictException, ForbiddenException, NotFoundException,
} from '@nestjs/common';
import { promises as fs } from 'fs';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PreviewEformPdfDto, PREVIEW_FORM_DATA_MAX_BYTES } from '../dto/preview-eform-pdf.dto';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { EformSignedUploadService, SIGNED_FORM_MAX_BYTES } from './eform-signed-upload.service';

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
        find: jest.fn(async () => []),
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

describe('EformSignedUploadService.previewDraftPdf', () => {
    it('renders the draft with the uniform approver block, tidy file name, and auto-fills department from profile', async () => {
        const { service, eformPdf } = setup(makeCtx());
        const res = await service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.VPN,
            startDate: '2026-12-01',
            endDate: '2027-02-28',
            formData: { alasan: 'Dinas', hostname: 'PC-QC-01' },
            useSavedSignature: true,
        });

        expect(res.fileName).toMatch(/^F-ICT-04_VPN_DRAFT_[A-Z-]+_v1\.pdf$/);
        expect(res.buffer.toString()).toBe('%PDF-1.4-draft');
        expect(eformPdf.generatePdf).toHaveBeenCalledWith(
            expect.objectContaining({
                requesterDepartment: 'QC',
                approvalMode: 'PAPER_UPLOAD',
                signatures: [expect.objectContaining({ signerRole: 'REQUESTER' })],
            }),
            undefined,
            expect.objectContaining({ qrText: 'DRAFT-VPN/v1', version: 1 }),
            expect.anything(),
        );
    });

    it('prints the job title the requester typed for a listed signer, or the account title when left blank', async () => {
        const { service, eformPdf, userRepo } = setup(makeCtx());
        (userRepo.findOne as jest.Mock).mockImplementation(async (opts: { where: { id?: string } }) => (opts.where.id === 'boss' || opts.where.id === 'gm'
            ? { id: opts.where.id, fullName: opts.where.id === 'boss' ? 'Alphin Santoso' : 'Yohanes', jobTitle: 'OPERATIONAL SUPPORT', siteId: 'site-1' }
            : { fullName: 'Leony Rustandy', jobTitle: 'QA', siteId: 'site-1', department: { name: 'QC' } }));
        await service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.VPN, startDate: '2026-12-01', endDate: '2027-02-28', formData: { alasan: 'Dinas' },
            manager: { userId: 'boss', jobTitle: 'Section Head QC' }, gm: { userId: 'gm', jobTitle: '  ' },
        } as any);
        expect((eformPdf.generatePdf.mock.calls.at(-1) as unknown[])[3]).toEqual({
            manager: { name: 'Alphin Santoso', jobTitle: 'Section Head QC' },
            kadiv: null,
            gm: { name: 'Yohanes', jobTitle: 'OPERATIONAL SUPPORT' },
            omitted: [],
            layout: 'VPN_2027',
        });
    });

    it('for VPN preview always uses VPN_2027 3-column layout with no omitted columns; non-VPN keeps legacy omitted rules', async () => {
        const omitted = async (account: object, formType = EFormType.VPN) => {
            const { service, eformPdf, userRepo } = setup(makeCtx());
            (userRepo.findOne as jest.Mock).mockResolvedValue({ fullName: 'Leony', siteId: 'site-1', ...account });
            await service.previewDraftPdf(REQUESTER as any, { formType, startDate: '2026-12-01', formData: {} } as any);
            return ((eformPdf.generatePdf.mock.calls.at(-1) as unknown[])[3] as { omitted: string[]; layout?: string });
        };
        expect(await omitted({ jobTitle: 'Staff', employeeId: '1' })).toMatchObject({ omitted: [], layout: 'VPN_2027' });
        expect(await omitted({ eformSignerMode: 'GM_ONLY' })).toMatchObject({ omitted: [], layout: 'VPN_2027' });
        expect(await omitted({ jobTitle: 'GENERAL MANAGER', employeeId: '1' })).toMatchObject({ omitted: [], layout: 'VPN_2027' });
        expect((await omitted({ eformSignerMode: 'GM_ONLY' }, EFormType.WEBSITE)).omitted).toEqual([]);
        expect((await omitted({ jobTitle: 'GENERAL MANAGER', employeeId: '1' }, EFormType.WEBSITE)).omitted).toEqual(['MANAGER', 'GM']);
    });

    it('rejects VPN preview when a signer name or job title cannot fit in 6 pt x 2 lines, and rejects kadiv on non-VPN', async () => {
        const { service } = setup(makeCtx());
        const tooLong = 'Kepala Divisi Pengembangan Infrastruktur Sistem Informasi Teknologi Korporat Regional';
        await expect(service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.VPN, startDate: '2026-12-01', endDate: '2027-02-28',
            kadiv: { name: 'Raka Putra', jobTitle: tooLong },
        } as any)).rejects.toThrow(/Kadiv:.*jabatan.*terlalu panjang/i);
        await expect(service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.WEBSITE, startDate: '2026-12-01',
            kadiv: { name: 'Raka Putra', jobTitle: 'Kadiv' },
        } as any)).rejects.toThrow(/Kolom Kadiv hanya berlaku untuk E-Form VPN 2027/i);
    });

    it('includes active cross-site signers in draft preview and works when requester has no siteId', async () => {
        const { service, eformPdf, userRepo } = setup(makeCtx());
        (userRepo.findOne as jest.Mock).mockImplementation(async (opts: { where: { id?: string } }) => {
            if (opts.where.id === 'gm-other') return { id: 'gm-other', fullName: 'Willy Hartono', jobTitle: 'GM ICT', siteId: 'site-2' };
            if (opts.where.id === 'boss-same') return { id: 'boss-same', fullName: 'Alphin Santoso', jobTitle: 'Kepala QC', siteId: 'site-1' };
            return { fullName: 'Leony Rustandy', jobTitle: 'QA', siteId: null, department: { name: 'QC' } };
        });
        await service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.VPN, startDate: '2026-12-01', endDate: '2027-02-28', formData: { alasan: 'Dinas' },
            manager: { userId: 'boss-same' }, gm: { userId: 'gm-other' },
        } as any);
        expect((eformPdf.generatePdf.mock.calls.at(-1) as unknown[])[3]).toEqual({
            manager: { name: 'Alphin Santoso', jobTitle: 'Kepala QC' },
            kadiv: null,
            gm: { name: 'Willy Hartono', jobTitle: 'GM ICT' },
            omitted: [],
            layout: 'VPN_2027',
        });
    });

    it('keeps IN_APP mode for SYNOLOGY_NAS or useAppApproval=true', async () => {
        const { service, eformPdf } = setup(makeCtx());
        await service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.SYNOLOGY_NAS,
            startDate: '2026-12-01',
        });
        expect(eformPdf.generatePdf).toHaveBeenLastCalledWith(
            expect.objectContaining({ approvalMode: 'IN_APP' }),
            undefined,
            expect.objectContaining({ version: 1 }),
            expect.anything(),
        );

        await service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.WEBSITE,
            startDate: '2026-12-01',
            useAppApproval: true,
        });
        expect(eformPdf.generatePdf).toHaveBeenLastCalledWith(
            expect.objectContaining({ approvalMode: 'IN_APP' }),
            undefined,
            expect.objectContaining({ version: 1 }),
            expect.anything(),
        );
    });

    it('rejects VPN preview period >12 months and oversized formData / string fields', async () => {
        const { service } = setup(makeCtx());
        await expect(service.previewDraftPdf(REQUESTER as any, {
            formType: EFormType.VPN,
            startDate: '2026-12-01',
            endDate: '2027-12-03',
        })).rejects.toThrow('Maksimal 12 bulan');

        const dto = plainToInstance(PreviewEformPdfDto, {
            formType: EFormType.WEBSITE,
            requestedWebsites: 'a'.repeat(4001),
            formData: { alasan: 'x'.repeat(PREVIEW_FORM_DATA_MAX_BYTES) },
        });
        const errs = (await validate(dto)).map((e) => e.property);
        expect(errs).toEqual(expect.arrayContaining(['requestedWebsites', 'formData']));
    });
});

describe('EformSignedUploadService.upload', () => {
    it('creates v1 PENDING_REVIEW upload, moves eform to PENDING_ICT, and logs EFORM_SIGNED_UPLOAD', async () => {
        const { service, manager, saved, notifier, audit } = setup(makeCtx(), null);
        const res = await service.upload(REQUESTER, TID, [pdfFile()]);

        expect(res.version).toBe(1);
        expect(saved[0].status).toBe('PENDING_REVIEW');
        expect(saved[0].files[0].fileName).toBe('form-ttd.pdf');
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, {
            status: EFormStatus.PENDING_ICT,
            signedUploadReminderSentAt: null,
        });
        expect(notifier.tellIctOnUpload).toHaveBeenCalledWith(expect.anything(), 'req-1', 1, false);
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ action: AuditAction.EFORM_SIGNED_UPLOAD }));
    });

    it('supersedes prior PENDING_REVIEW uploads on re-upload and preserves old versions', async () => {
        const { service, manager, notifier } = setup(makeCtx({ status: EFormStatus.PENDING_ICT }), { id: 'up-1', version: 1 });
        const res = await service.upload(REQUESTER, TID, [pdfFile({ originalname: 'form-v2.png', mimetype: 'image/png', filename: '22222222-2222-4222-8222-222222222222.png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]) })]);

        expect(res.version).toBe(2);
        expect(manager.update).toHaveBeenCalledWith(
            EFormSignedUpload,
            { eformRequestId: 'ef-1', status: 'PENDING_REVIEW' },
            { status: 'SUPERSEDED' },
        );
        expect(notifier.tellIctOnUpload).toHaveBeenCalledWith(expect.anything(), 'req-1', 2, true);
    });

    it('ignores client text/html mimetype on %PDF file and stores/serves application/pdf', async () => {
        const { service, saved } = setup(makeCtx(), null);
        const xssAttempt = pdfFile({
            originalname: 'form-ttd.pdf',
            mimetype: 'text/html',
            filename: '33333333-3333-4333-8333-333333333333.pdf',
            buffer: Buffer.from('%PDF-1.4\n<script>alert(1)</script>'),
        });
        await service.upload(REQUESTER, TID, [xssAttempt]);

        expect(saved[0].files[0].mimeType).toBe('application/pdf');
        const served = await setup(makeCtx(), {
            id: UPID,
            files: [{ id: FID, storedName: '33333333-3333-4333-8333-333333333333.pdf', fileName: 'form-ttd.pdf', mimeType: 'text/html', sizeBytes: 100 }],
        }).service.getFile({ userId: 'req-1', role: UserRole.USER, siteId: 'site-1' }, TID, UPID, FID);
        expect(served.mimeType).toBe('application/pdf');
    });

    it('keeps stored files and returns success even when post-commit notifier throws', async () => {
        const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        const { service, notifier } = setup(makeCtx(), null);
        notifier.tellIctOnUpload.mockRejectedValueOnce(new Error('notification failed'));

        const res = await service.upload(REQUESTER, TID, [pdfFile()]);
        expect(res.version).toBe(1);
        expect(unlinkSpy).not.toHaveBeenCalled();
        unlinkSpy.mockRestore();
    });

    it('rejects >3 files, >10MB files, or spoofed magic bytes and cleans up stored files on failure', async () => {
        const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        const { service } = setup(makeCtx());
        const spoof = pdfFile({ originalname: 'bad.pdf', buffer: Buffer.from('not-a-pdf') });

        await expect(service.upload(REQUESTER, TID, [spoof])).rejects.toBeInstanceOf(BadRequestException);
        expect(unlinkSpy).toHaveBeenCalled();

        await expect(service.upload(REQUESTER, TID, [pdfFile(), pdfFile(), pdfFile(), pdfFile()]))
            .rejects.toThrow('Maksimal 3 file');
        await expect(service.upload(REQUESTER, TID, [pdfFile({ size: SIGNED_FORM_MAX_BYTES + 1 })]))
            .rejects.toBeInstanceOf(BadRequestException);
        unlinkSpy.mockRestore();
    });

    it('forbids non-requester non-ICT users and refuses legacy IN_APP requests', async () => {
        const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        const other: FlowActor = { userId: 'other', role: UserRole.USER, siteId: 'site-1', fullName: 'Other' };
        await expect(setup(makeCtx()).service.upload(other, TID, [pdfFile()])).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(makeCtx({ approvalMode: 'IN_APP' })).service.upload(REQUESTER, TID, [pdfFile()])).rejects.toBeInstanceOf(ConflictException);
        unlinkSpy.mockRestore();
    });
});

describe('EformSignedUploadService.revise & getFile', () => {
    it('marks latest upload REVISION_REQUESTED, returns status to AWAITING_SIGNED_UPLOAD, logs EFORM_SIGNED_REVISION, and notifies requester', async () => {
        const latest = { id: UPID, version: 1, status: 'PENDING_REVIEW' } as EFormSignedUpload;
        const { service, manager, notifier, audit } = setup(makeCtx({ status: EFormStatus.PENDING_ICT }), latest);

        const res = await service.revise(ICT, TID, 'Tanda tangan atasan belum terlihat jelas');

        expect(res.status).toBe('REVISION_REQUESTED');
        expect(res.revisionReason).toBe('Tanda tangan atasan belum terlihat jelas');
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, {
            status: EFormStatus.AWAITING_SIGNED_UPLOAD,
            signedUploadReminderSentAt: null,
        });
        expect(notifier.tellRequester).toHaveBeenCalledWith(expect.anything(), 'Revisi form ber-TTD diminta', expect.stringContaining('Tanda tangan atasan belum terlihat jelas'));
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ action: AuditAction.EFORM_SIGNED_REVISION }));
    });

    it('nobody had to sign: the refused form does not stop the request, it stays with ICT', async () => {
        const ctx = makeCtx({ status: EFormStatus.PENDING_ICT });
        Object.assign(ctx.flow, { signerPolicy: 'OPTIONAL', route: 'NONE' });
        const { service, manager } = setup(ctx, { id: UPID, version: 1, status: 'PENDING_REVIEW' });
        await service.revise(ICT, TID, 'Scan terpotong');
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, { status: EFormStatus.PENDING_ICT, signedUploadReminderSentAt: null });
    });

    it('rejects short reason or non-ICT user', async () => {
        await expect(setup(makeCtx({ status: EFormStatus.PENDING_ICT })).service.revise(REQUESTER, TID, 'Kurang jelas'))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(makeCtx({ status: EFormStatus.PENDING_ICT })).service.revise(ICT, TID, 'ok'))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it('enforces auth scope on getFile download', async () => {
        const row = {
            id: UPID,
            files: [{ id: FID, storedName: '11111111-1111-4111-8111-111111111111.pdf', fileName: 'ttd.pdf', mimeType: 'application/pdf', sizeBytes: 100 }],
        };
        const { service } = setup(makeCtx(), row);
        const file = await service.getFile({ userId: 'req-1', role: UserRole.USER, siteId: 'site-1' }, TID, UPID, FID);
        expect(file.fileName).toBe('ttd.pdf');

        await expect(service.getFile({ userId: 'stranger', role: UserRole.USER, siteId: 'site-1' }, TID, UPID, FID))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.getFile({ userId: 'it-other', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-2' }, TID, UPID, FID))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(makeCtx(), null).service.getFile({ userId: 'req-1', role: UserRole.USER, siteId: 'site-1' }, TID, UPID, FID))
            .rejects.toBeInstanceOf(NotFoundException);

        // kadivId (including cross-site ICT) can open normal uploads, never DISCARDED ones.
        const kadivCtx = makeCtx();
        Object.assign(kadivCtx.flow, { kadivId: 'kadiv-1' });
        await expect(setup(kadivCtx, row).service.getFile({ userId: 'kadiv-1', role: UserRole.USER, siteId: 'site-9' }, TID, UPID, FID))
            .resolves.toMatchObject({ fileName: 'ttd.pdf' });
        await expect(setup(kadivCtx, { ...row, status: 'DISCARDED' }).service.getFile({ userId: 'kadiv-1', role: UserRole.AGENT, siteId: 'site-2' }, TID, UPID, FID))
            .rejects.toBeInstanceOf(NotFoundException);
    });
});

describe('EformSignedUploadService: older requests signed in the app', () => {
    const inApp = (status = EFormStatus.PENDING_GM, formType = EFormType.VPN) => makeCtx({ approvalMode: 'IN_APP', status, formType });
    const change = (env: ReturnType<typeof setup>) => (env.manager.update.mock.calls as unknown as Array<[unknown, unknown, Record<string, unknown>]>);

    it('ICT stores a paper form without touching the running approval; the requester and Synology NAS cannot', async () => {
        const env = setup(inApp());
        await env.service.upload(ICT, TID, [pdfFile()]);
        expect(env.saved[0]).toMatchObject({ version: 1, status: 'PENDING_REVIEW' });
        expect(change(env).some(([entity]) => entity === EFormRequest)).toBe(false);
        expect(env.notifier.tellIctOnUpload).not.toHaveBeenCalled();
        await expect(setup(inApp()).service.upload(REQUESTER, TID, [pdfFile()])).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(inApp(EFormStatus.PENDING_ICT, EFormType.SYNOLOGY_NAS)).service.upload(ICT, TID, [pdfFile()])).rejects.toBeInstanceOf(ConflictException);
    });

    it('ICT takes a wrong file back: it is marked, not deleted', async () => {
        const env = setup(inApp(), { id: UPID, version: 1, status: 'PENDING_REVIEW' });
        await env.service.discard(ICT, TID, UPID);
        expect(change(env)).toEqual([[EFormSignedUpload, { id: UPID }, expect.objectContaining({ status: 'DISCARDED', reviewedById: 'it-1' })]]);
        expect(env.audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ newValue: { ticketId: TID, uploadId: UPID } }));
    });

    it('is refused to anyone else, on the normal paper flow, and for a version that is evidence', async () => {
        const pending = { id: UPID, version: 1, status: 'PENDING_REVIEW' as const };
        for (const actor of [REQUESTER, { ...ICT, role: UserRole.MANAGER }, { ...ICT, siteId: 'site-2' }]) {
            await expect(setup(inApp(), pending).service.discard(actor, TID, UPID)).rejects.toBeInstanceOf(ForbiddenException);
        }
        await expect(setup(makeCtx({ status: EFormStatus.PENDING_ICT }), pending).service.discard(ICT, TID, UPID)).rejects.toBeInstanceOf(ConflictException);
        for (const status of ['VALIDATED', 'STALE'] as const) {
            await expect(setup(inApp(), { ...pending, status }).service.discard(ICT, TID, UPID)).rejects.toBeInstanceOf(ConflictException);
        }
        await expect(setup(inApp(), null).service.discard(ICT, TID, UPID)).rejects.toBeInstanceOf(NotFoundException);
    });
});

describe('EformSignedUploadService.previewDraftPdf delegation (PR 3)', () => {
    const TARGET_ID = '22222222-3333-4444-8555-666666666666';

    it.each([
        UserRole.USER, UserRole.AGENT, UserRole.AGENT_ADMIN, UserRole.AGENT_ORACLE, UserRole.AGENT_MOBILE_DEV, UserRole.MANAGER,
    ])('rejects %s previewing a draft PDF for another user with 403', async (role) => {
        const { service, eformPdf } = setup(makeCtx());
        await expect(service.previewDraftPdf({ userId: 'it-1', role, siteId: 'site-1', fullName: 'Actor' } as any, {
            formType: EFormType.VPN,
            requesterId: TARGET_ID,
            startDate: '2027-01-02',
            endDate: '2027-02-02',
        })).rejects.toBeInstanceOf(ForbiddenException);
        expect(eformPdf.generatePdf).not.toHaveBeenCalled();
    });

    it('uses target requester identity/policy, also for a Synology NAS draft, and never attaches creator signature', async () => {
        const { service, eformPdf, userRepo } = setup(makeCtx());
        const target = {
            id: TARGET_ID, fullName: 'Rina Kirana', email: 'rina@example.test', isActive: true,
            jobTitle: 'Manager Penjualan', employeeId: '10999', department: { name: 'Penjualan' }, site: { code: 'BDG', name: 'Bandung' },
        };
        userRepo.findOne.mockResolvedValue(target as any);
        const userSignatures = { prepareSigningSnapshot: jest.fn() };
        Object.assign(service, { userSignatures });

        const nas = await service.previewDraftPdf({ userId: 'it-1', role: UserRole.ADMIN, siteId: 'site-1', fullName: 'Nadia' } as any, {
            formType: EFormType.SYNOLOGY_NAS,
            requesterId: TARGET_ID,
            startDate: '2027-01-02',
            useSavedSignature: true,
            signatureData: 'data:image/png;base64,CREATOR_SIG',
        });
        expect(nas.fileName).toBe('F-ICT-04_SYNOLOGY-NAS_DRAFT_RINA-KIRANA_v1.pdf');
        expect((eformPdf.generatePdf.mock.calls[0] as unknown as [any])[0].signatures).toEqual([]);

        const res = await service.previewDraftPdf({ userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'Nadia' } as any, {
            formType: EFormType.WEBSITE,
            requesterId: TARGET_ID,
            startDate: '2027-01-02',
            useSavedSignature: true,
            signatureData: 'data:image/png;base64,CREATOR_SIG',
        });

        expect(userSignatures.prepareSigningSnapshot).not.toHaveBeenCalled();
        const [draftReq] = eformPdf.generatePdf.mock.calls[1] as unknown as [any];
        expect(draftReq.requesterId).toBe(TARGET_ID);
        expect(draftReq.requesterName).toBe('Rina Kirana');
        expect(draftReq.requesterDepartment).toBe('Penjualan');
        expect(draftReq.requesterJobTitle).toBe('Manager Penjualan');
        expect(draftReq.signatures).toEqual([]);
        expect(res.fileName).toBe('F-ICT-04_WEBSITE_DRAFT_RINA-KIRANA_v1.pdf');
    });
});

describe('EformSignedUploadService cross-site OPS creator access', () => {
    const OPS_CREATOR: FlowActor = { userId: 'ops-creator', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-2', fullName: 'Nadia OPS' };
    const OPS_OTHER: FlowActor = { userId: 'ops-other', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-2', fullName: 'Bima OPS' };
    const makeDelegatedCtx = (over: Parameters<typeof makeCtx>[0] = {}) => {
        const ctx = makeCtx(over);
        Object.assign(ctx.ticket, { createdById: OPS_CREATOR.userId });
        return ctx;
    };

    it('lets cross-site OPS creator upload and read non-DISCARDED signed forms, while blocking DISCARDED, revise, discard, and repair', async () => {
        const uploadEnv = setup(makeDelegatedCtx(), null);
        const saved = await uploadEnv.service.upload(OPS_CREATOR, TID, [pdfFile()]);
        expect(saved.version).toBe(1);

        const row = {
            id: UPID,
            status: 'PENDING_REVIEW' as const,
            files: [{ id: FID, storedName: '11111111-1111-4111-8111-111111111111.pdf', fileName: 'ttd.pdf', mimeType: 'application/pdf', sizeBytes: 100 }],
        };
        await expect(setup(makeDelegatedCtx(), row).service.getFile(OPS_CREATOR, TID, UPID, FID)).resolves.toMatchObject({ fileName: 'ttd.pdf' });
        await expect(setup(makeDelegatedCtx(), { ...row, status: 'DISCARDED' as const }).service.getFile(OPS_CREATOR, TID, UPID, FID)).rejects.toBeInstanceOf(NotFoundException);

        const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        await expect(setup(makeDelegatedCtx({ status: EFormStatus.CONFIRMED })).service.upload(OPS_CREATOR, TID, [pdfFile()], { repair: true }))
            .rejects.toBeInstanceOf(ForbiddenException);
        unlinkSpy.mockRestore();
        await expect(setup(makeDelegatedCtx({ status: EFormStatus.PENDING_ICT }), row as any).service.revise(OPS_CREATOR, TID, 'TTD kurang jelas'))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(makeDelegatedCtx({ approvalMode: 'IN_APP', status: EFormStatus.PENDING_ICT }), row as any).service.discard(OPS_CREATOR, TID, UPID))
            .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('keeps cross-site non-creator OPS and demoted creators blocked (403) on upload and getFile', async () => {
        const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue(undefined);
        const row = {
            id: UPID,
            status: 'PENDING_REVIEW' as const,
            files: [{ id: FID, storedName: '11111111-1111-4111-8111-111111111111.pdf', fileName: 'ttd.pdf', mimeType: 'application/pdf', sizeBytes: 100 }],
        };
        await expect(setup(makeDelegatedCtx()).service.upload(OPS_OTHER, TID, [pdfFile()])).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(makeDelegatedCtx(), row).service.getFile(OPS_OTHER, TID, UPID, FID)).rejects.toBeInstanceOf(ForbiddenException);

        for (const revokedRole of [UserRole.USER, UserRole.AGENT, UserRole.AGENT_ADMIN]) {
            const demoted: FlowActor = { ...OPS_CREATOR, role: revokedRole };
            await expect(setup(makeDelegatedCtx()).service.upload(demoted, TID, [pdfFile()])).rejects.toBeInstanceOf(ForbiddenException);
            await expect(setup(makeDelegatedCtx(), row).service.getFile(demoted, TID, UPID, FID)).rejects.toBeInstanceOf(ForbiddenException);
        }
        unlinkSpy.mockRestore();
    });
});

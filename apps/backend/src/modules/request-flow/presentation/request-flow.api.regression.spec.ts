import 'reflect-metadata';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as request from 'supertest';
import { AuditService } from '../../audit/audit.service';
import { JwtAuthGuard } from '../../auth/infrastructure/guards/jwt-auth.guard';
import { EFormDocumentController } from '../../eform-request/eform-document.controller';
import { EFormDocumentService } from '../../eform-request/eform-document.service';
import { EFormGmService } from '../../eform-request/eform-gm.service';
import { EFormRequestService } from '../../eform-request/eform-request.service';
import { EFormStatus, EFormType } from '../../eform-request/entities';
import { NotInEformFlowGuard } from '../../eform-request/ticket-link/not-in-eform-flow.guard';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareAssetService } from '../../hardware-request/services/hardware-asset.service';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { InstallationScheduleService } from '../../hardware-request/services/installation-schedule.service';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { DevicesAccessService } from '../services/devices-access.service';
import { EformSignedUploadService } from '../services/eform-signed-upload.service';
import { ApproverDirectoryService } from '../services/approver-directory.service';
import { RequestConfirmFlowService } from '../services/request-confirm-flow.service';
import { RequestDetailsEditService } from '../services/request-details-edit.service';
import { RequestDocumentRepairService } from '../services/request-document-repair.service';
import { RequestDocumentNumberService } from '../services/request-document-number.service';
import { FinalDocumentService } from '../services/final-document.service';
import { NasDraftService } from '../services/nas-draft.service';
import { RequestDocumentService } from '../services/request-document.service';
import { RequestFlowLegacyService } from '../services/request-flow-legacy.service';
import { RequestFlowQueryService } from '../services/request-flow-query.service';
import { RequestFlowReader, type FlowContext } from '../services/request-flow-reader';
import { RequestFlowReviewService } from '../services/request-flow-review.service';
import { RequestFlowService } from '../services/request-flow.service';
import { RequestFlowStepper } from '../services/request-flow-stepper';
import { RequestFulfillFlowService } from '../services/request-fulfill-flow.service';
import { RequestInstallFlowService } from '../services/request-install-flow.service';
import { RequestItemsService } from '../services/request-items.service';
import { RequestProcurementFlowService } from '../services/request-procurement-flow.service';
import { RequestFlowController } from './request-flow.controller';

const TICKET_ID = '0b6d3c4e-1111-4222-8333-444455556677';
const EFORM_ID = '1c7e4d5f-1111-4222-8333-444455556688';
const ITEM_ID = '2d8f5e6a-1111-4222-8333-444455556699';
const GM_ID = '3e9a6f7b-1111-4222-8333-444455556600';
const MGR_ID = '4f0b708c-1111-4222-8333-444455556611';
const ALT_MGR_ID = '501c819d-1111-4222-8333-444455556622';
const SIGNATURE = 'data:image/png;base64,AAAA';

describe('RequestFlow & EForm GM API regression (real ValidationPipe & RolesGuard)', () => {
    let app: INestApplication;
    let uploadDir: string;
    let prevUploadDir: string | undefined;
    let actor: { userId: string; role: UserRole; siteId: string | null; fullName: string };
    let flowCtx: FlowContext;
    let agreedCount: number;
    let eformRow: Record<string, any>;
    let isGmActive: boolean;
    let hardwareCmd: {
        completeInstallationWith: jest.Mock;
        confirmInstallationWith: jest.Mock;
        announceInstallCompleted: jest.Mock;
        reviewWith: jest.Mock;
        approveAndStartWith: jest.Mock;
    };
    let docsSvc: { bump: jest.Mock };
    const finalsSvc = { preview: jest.fn(), build: jest.fn() };
    const repairSvc = { repair: jest.fn() };
    let activeUserIds: Set<string>;
    let notifier: { askApprover: jest.Mock; tellRequester: jest.Mock; tellUser: jest.Mock };

    beforeAll(async () => {
        const sharp = require('sharp');
        const validJpeg: Buffer = await sharp({
            create: { width: 1, height: 1, channels: 3, background: { r: 0, g: 255, b: 0 } },
        }).jpeg().toBuffer();

        prevUploadDir = process.env.UPLOAD_DIR;
        uploadDir = mkdtempSync(join(tmpdir(), 'idesk-api-reg-'));
        mkdirSync(join(uploadDir, 'install'), { recursive: true });
        writeFileSync(join(uploadDir, 'install', 'proof.jpg'), validJpeg);
        writeFileSync(join(uploadDir, 'trunc.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
        writeFileSync(join(uploadDir, 'spoof.png'), Buffer.from('%PDF-1.4 fake'));
        process.env.UPLOAD_DIR = uploadDir;

        const repoMap = {
            HardwareRequest: { findOne: jest.fn(async () => ({ ...flowCtx.hardware })), save: jest.fn(async (v: unknown) => v) },
            HardwareRequestActivity: { create: jest.fn((v: unknown) => v), save: jest.fn(async (v: unknown) => v) },
        };
        const manager = {
            find: jest.fn(async (entity: { name?: string }) => entity?.name === 'HardwareRequestItem' ? flowCtx.hardware?.items ?? [] : []),
            findOne: jest.fn(async (_e: unknown, opts?: any) => (opts?.where?.id ? { id: opts.where.id, isActive: activeUserIds.has(opts.where.id) } : null)),
            save: jest.fn(async (_e: unknown, v: unknown) => v),
            create: jest.fn((_e: unknown, v: unknown) => v),
            count: jest.fn(async () => agreedCount),
            update: jest.fn(async () => ({})),
            delete: jest.fn(async () => undefined),
            getRepository: jest.fn((entity: { name?: string }) =>
                entity?.name === HardwareRequest.name ? repoMap.HardwareRequest : repoMap.HardwareRequestActivity,
            ),
        };
        hardwareCmd = {
            completeInstallationWith: jest.fn(async () => ({ id: 'hr-1', status: RequestStatus.AWAITING_USER_CONFIRMATION })),
            confirmInstallationWith: jest.fn(async () => ({ saved: { id: 'hr-1', status: RequestStatus.COMPLETED }, announce: jest.fn() })),
            announceInstallCompleted: jest.fn(),
            reviewWith: jest.fn(async () => ({})),
            approveAndStartWith: jest.fn(async () => ({})),
        };
        docsSvc = { bump: jest.fn(async () => 2) };
        activeUserIds = new Set([GM_ID, ALT_MGR_ID]);
        notifier = { askApprover: jest.fn(async () => undefined), tellRequester: jest.fn(async () => undefined), tellUser: jest.fn(async () => undefined) };

        const dataSource = { transaction: async (cb: (m: unknown) => unknown) => cb(manager), manager: { findOne: jest.fn(async () => null) } };
        const reader = { load: jest.fn(async () => flowCtx) };
        const assets = { createAssetsWith: jest.fn(async () => undefined) };
        const schedules = { completeWith: jest.fn(async () => undefined) };
        const linked = { record: jest.fn(async () => undefined), recordWithin: jest.fn(async () => async () => undefined) };
        const stepper = new RequestFlowStepper(hardwareCmd as never, docsSvc as never, linked as never);
        const installService = new RequestInstallFlowService(
            dataSource as never, reader as never, assets as never, schedules as never,
            hardwareCmd as never, docsSvc as never, stepper as never,
        );
        const fulfillService = new RequestFulfillFlowService(
            dataSource as never, reader as never, {} as never, docsSvc as never, stepper, notifier as never,
            { logAsync: jest.fn() } as never, finalsSvc as never,
        );
        const userRepo = {
            exists: jest.fn(async ({ where }: { where: { id: string; isActive: boolean } }) => activeUserIds.has(where.id)),
            findOne: jest.fn(async () => null),
        };
        const reviewService = new RequestFlowReviewService(
            dataSource as never, reader as never, stepper, docsSvc as never,
            notifier as never, hardwareCmd as never, { emit: jest.fn() } as never, userRepo as never,
        );

        const eformRepo = { findOne: jest.fn(async () => eformRow), save: jest.fn(async (v: any) => v) };
        const approvalsRepo = { findOne: jest.fn(async () => null), delete: jest.fn(async () => undefined), save: jest.fn(async (v: any) => v) };
        const eformRequests = {
            assertActiveUser: jest.fn(async () => {
                if (!isGmActive) throw new BadRequestException('GM yang dipilih tidak ditemukan atau tidak aktif');
            }),
        };
        const gmService = new EFormGmService(
            eformRepo as never, approvalsRepo as never, { save: jest.fn() } as never,
            eformRequests as never, { logAsync: jest.fn() } as never, { emit: jest.fn() } as never,
        );

        const mod = await Test.createTestingModule({
            controllers: [RequestFlowController, EFormDocumentController],
            providers: [
                { provide: RequestInstallFlowService, useValue: installService },
                { provide: RequestFulfillFlowService, useValue: fulfillService },
                { provide: RequestFlowReviewService, useValue: reviewService },
                { provide: EFormGmService, useValue: gmService },
                { provide: EFormDocumentService, useValue: {} },
                { provide: RequestDocumentService, useValue: docsSvc },
                { provide: FinalDocumentService, useValue: finalsSvc },
                { provide: RequestDocumentRepairService, useValue: repairSvc },
                { provide: RequestFlowStepper, useValue: stepper },
                { provide: AuditService, useValue: { logAsync: jest.fn() } },
                { provide: EventEmitter2, useValue: { emit: jest.fn() } },
                { provide: HardwareAssetService, useValue: assets },
                { provide: InstallationScheduleService, useValue: schedules },
                { provide: HardwareRequestCommandService, useValue: hardwareCmd },
                { provide: RequestFlowReader, useValue: reader },
                { provide: EFormRequestService, useValue: eformRequests },
                ...([
                    RequestFlowService, RequestFlowQueryService, RequestItemsService,
                    RequestProcurementFlowService, RequestConfirmFlowService,
                    RequestDocumentNumberService, DevicesAccessService, RequestFlowLegacyService,
                    RequestDetailsEditService, EformSignedUploadService, ApproverDirectoryService,
                    NasDraftService,
                ].map((token) => ({ provide: token, useValue: {} }))),
            ],
        })
            .overrideGuard(JwtAuthGuard)
            .useValue({
                canActivate: (ctx: any) => {
                    ctx.switchToHttp().getRequest().user = actor;
                    return true;
                },
            })
            .overrideGuard(NotInEformFlowGuard)
            .useValue({ canActivate: () => true })
            .compile();

        app = mod.createNestApplication();
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.init();
    });

    afterAll(async () => {
        await app?.close();
        if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
        else process.env.UPLOAD_DIR = prevUploadDir;
        rmSync(uploadDir, { recursive: true, force: true });
    });

    beforeEach(() => {
        jest.clearAllMocks();
        actor = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'Bagas ICT' };
        agreedCount = 0;
        isGmActive = true;
        flowCtx = {
            flow: { id: 'flow-1', ticketId: TICKET_ID, kind: 'HARDWARE', route: 'NONE', hardwareSource: 'IT_STOCK', returnedReason: null, documentVersion: 1 } as never,
            ticket: { id: TICKET_ID, ticketNumber: '051026-GEN-0006', siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
            kind: 'HARDWARE', requesterId: 'req-1', requesterName: 'Andi', number: 'HR-2026-0001',
            hardware: {
                id: 'hr-1', siteId: 'site-1', requestNumber: 'HR-2026-0001', recipientName: 'Andi', status: RequestStatus.INSTALLATION,
                items: [{ id: ITEM_ID, deliveryStatus: 'ARRIVED', quantity: 1, categorySnapshot: { name: 'Laptop' } } as any],
            } as never,
            eform: null, signed: { manager: false, gm: false }, phase: 'other', step: null, approverId: null,
        };
        eformRow = {
            id: EFORM_ID, formType: EFormType.VPN, siteId: 'site-1', requesterId: 'req-1', status: EFormStatus.PENDING_GM,
            approvalMode: 'IN_APP', currentApproverId: GM_ID, requiresGm: true, gmApproverId: GM_ID, gmApprovedAt: null,
        };
    });

    it('POST /request-flow/:ticketId/final-document/repair: ICT only, and a reason and the version it replaces are required', async () => {
        repairSvc.repair.mockResolvedValue({ version: 7 });
        const post = () => request(app.getHttpServer()).post(`/request-flow/${TICKET_ID}/final-document/repair`);
        const body = { uploadId: EFORM_ID, layout: 'AUTO', server: '203.0.113.24', username: 'uji.vpn', password: 'Fiktif#1', useSavedSignature: true, reason: '  IP salah ketik ', replacesVersion: 6 };

        await post().send(body).expect(200, { version: 7 });
        expect(repairSvc.repair).toHaveBeenCalledWith(expect.objectContaining({ userId: 'it-1' }), TICKET_ID, expect.objectContaining({ reason: 'IP salah ketik', replacesVersion: 6 }), expect.anything());

        for (const bad of [{ reason: undefined }, { reason: '  abc  ' }, { replacesVersion: undefined }, { accessExpiresAt: '31-12-2027' }, { uploadId: 'x' }, { mode: 'NO_CREDENTIALS' }]) {
            await post().send({ ...body, ...bad }).expect(400);
        }
        for (const role of [UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE]) {
            actor = { ...actor, role };
            await post().send(body).expect(403);
        }
        expect(repairSvc.repair).toHaveBeenCalledTimes(1);
    });

    it('POST /request-flow/:ticketId/final-document/preview: ICT only, checked input, never cached, says what was made', async () => {
        finalsSvc.preview.mockResolvedValue({ buffer: Buffer.from('%PDF-uji'), form: 'TWO_PAGE', twoPageReason: 'TILT' });
        const post = () => request(app.getHttpServer()).post(`/request-flow/${TICKET_ID}/final-document/preview`);
        const cell = { quad: [0, 0, 0.5, 0, 0.5, 0.1, 0, 0.1], paper: '#fafaf5' };
        const position = { page: 0, server: cell, username: cell, password: cell, grantedOn: cell, grantedBy: cell, signature: cell };
        const body = { uploadId: EFORM_ID, layout: 'AUTO', server: '203.0.113.24', username: 'uji.vpn', password: 'Fiktif#1' };

        const res = await post().send({ ...body, position }).expect(200);
        expect(res.headers).toMatchObject({ 'x-document-form': 'TWO_PAGE', 'x-two-page-reason': 'TILT', 'cache-control': 'private, no-store', 'content-type': 'application/pdf' });
        expect(res.headers['content-disposition']).not.toContain('Fiktif');
        expect(finalsSvc.preview).toHaveBeenCalledWith(expect.objectContaining({ userId: 'it-1' }), TICKET_ID, expect.objectContaining({ password: 'Fiktif#1' }));

        await post().send({ ...body, uploadId: 'bukan-uuid' }).expect(400);
        await post().send({ ...body, paperEndDate: '31-12-2027' }).expect(400);
        await post().send({ ...body, position: { ...position, server: { quad: [0, 0, 2, 0, 2, 1, 0, 1] } } }).expect(400);
        await post().send({ ...body, position: { ...position, server: { quad: [0, 0] } } }).expect(400);
        await post().send({ ...body, accessExpiresAt: '31-12-2027' }).expect(400);
        for (const role of [UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE]) {
            actor = { ...actor, role };
            await post().send(body).expect(403);
        }
        expect(finalsSvc.preview).toHaveBeenCalledTimes(1);
    });

    it('POST /request-flow/:ticketId/fulfill only accepts a reason to close paper upload without access', async () => {
        flowCtx = {
            ...flowCtx, kind: 'EFORM', hardware: null, phase: 'other',
            eform: { ...eformRow, approvalMode: 'PAPER_UPLOAD', status: EFormStatus.AWAITING_SIGNED_UPLOAD } as never,
        };
        const post = () => request(app.getHttpServer()).post(`/request-flow/${TICKET_ID}/fulfill`);
        const closure = { mode: 'NO_CREDENTIALS', withoutRequester: true, note: 'Bukti tanda tangan belum diterima' };
        await post().send({ ...closure, mode: 'CREDENTIALS', username: 'test', password: 'only-synthetic' }).expect(400);
        await post().send({ ...closure, signatureData: SIGNATURE }).expect(400);
        await post().send({ ...closure, note: ' ' }).expect(400);
        await post().send({ ...closure, withoutRequester: false }).expect(409);
        actor = { ...actor, role: UserRole.ADMIN, siteId: 'site-2' };
        await post().send(closure).expect(403);
        actor = { ...actor, siteId: 'site-1' };
        await post().send(closure).expect(200, { status: EFormStatus.CANCELLED, mode: 'NO_CREDENTIALS' });
        expect(notifier.tellRequester).toHaveBeenCalledTimes(1);
        expect(notifier.tellRequester).toHaveBeenCalledWith(expect.anything(), 'Ditutup tanpa pemberian akses', expect.stringContaining(closure.note));
    });

    it('POST /request-flow/:ticketId/install-done keeps requester confirmation on direct handover even when complete: true', async () => {
        const res = await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({
                assets: [{ itemId: ITEM_ID, code: 'AST-0001' }],
                signatureData: SIGNATURE,
                photoUrl: '/uploads/install/proof.jpg',
                notes: 'Perangkat diserahkan langsung dan dites normal.',
                complete: true,
            })
            .expect(200);

        expect(res.body).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
        expect(hardwareCmd.confirmInstallationWith).not.toHaveBeenCalled();
        expect(hardwareCmd.announceInstallCompleted).toHaveBeenCalled();
    });

    it('POST /request-flow/:ticketId/install-done rejects external links, spoofed PNG bytes, non-IT_STOCK direct handover, and non-ICT roles', async () => {
        const baseNotes = 'Perangkat sudah terpasang dengan baik di ruang server.';
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: 'https://evil.example.com/a.jpg', notes: baseNotes })
            .expect(400);

        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: '/uploads/spoof.png', notes: baseNotes })
            .expect(400);

        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: '/uploads/trunc.jpg', notes: baseNotes })
            .expect(400);

        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: '/uploads/missing.jpg', notes: baseNotes })
            .expect(400);

        flowCtx.flow.hardwareSource = 'ANNUAL_BUDGET' as any;
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: '/uploads/install/proof.jpg', notes: baseNotes })
            .expect(409);

        actor = { ...actor, role: UserRole.USER };
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], signatureData: SIGNATURE, photoUrl: '/uploads/install/proof.jpg', notes: baseNotes })
            .expect(403);
    });

    it('POST /request-flow/:ticketId/install-done allows withoutRequester on NON_BUDGET/ANNUAL_BUDGET without photo or signature when notes are valid', async () => {
        flowCtx.flow.hardwareSource = 'ANNUAL_BUDGET' as any;
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({ assets: [{ itemId: ITEM_ID, code: 'AST-0001' }], withoutRequester: true })
            .expect(400);

        const res = await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/install-done`)
            .send({
                assets: [{ itemId: ITEM_ID, code: 'AST-0001' }],
                withoutRequester: true,
                notes: 'Pemohon tidak memilih jadwal; perangkat sudah dipasang di meja kerja.',
            })
            .expect(200);

        expect(res.body).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
        expect(hardwareCmd.announceInstallCompleted).toHaveBeenCalled();
    });

    it('PATCH /eform-request/:id/gm-step rejects null/inactive GM when requiresGm is true and allows disabling GM', async () => {
        await request(app.getHttpServer())
            .patch(`/eform-request/${EFORM_ID}/gm-step`)
            .send({ requiresGm: true, gmApproverId: null })
            .expect(400);

        isGmActive = false;
        await request(app.getHttpServer())
            .patch(`/eform-request/${EFORM_ID}/gm-step`)
            .send({ requiresGm: true, gmApproverId: GM_ID })
            .expect(400);

        await request(app.getHttpServer())
            .patch(`/eform-request/${EFORM_ID}/gm-step`)
            .send({ requiresGm: false, gmApproverId: null })
            .expect(200);
    });

    it('POST /request-flow/:ticketId/review recovers signed inactive manager via both routes while rejecting unsigned inactive manager, signer swap, and cross-site ICT', async () => {
        activeUserIds = new Set([GM_ID, ALT_MGR_ID]); // MGR_ID is inactive
        const recoveryCtx = (): FlowContext => ({
            flow: { id: 'flow-1', ticketId: TICKET_ID, kind: 'HARDWARE', route: 'MANAGER_GM', managerId: MGR_ID, gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: 'Pilih GM penyetuju', documentVersion: 2 } as never,
            ticket: { id: TICKET_ID, ticketNumber: '051026-GEN-0006', siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
            kind: 'HARDWARE', requesterId: 'req-1', requesterName: 'Andi', number: 'HR-2026-0001',
            hardware: { id: 'hr-1', requestNumber: 'HR-2026-0001', recipientName: 'Andi', status: RequestStatus.UNDER_REVIEW, items: [] } as never,
            eform: null, signed: { manager: true, gm: false }, phase: 'review', step: null, approverId: null,
        });

        flowCtx = recoveryCtx();
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/review`)
            .send({ route: 'MANAGER_GM', managerId: MGR_ID, gmId: GM_ID, hardwareSource: 'NON_BUDGET' })
            .expect(200);
        expect(notifier.askApprover).toHaveBeenCalledWith(expect.anything(), 'GM', GM_ID);

        notifier.askApprover.mockClear();
        flowCtx = recoveryCtx();
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/review`)
            .send({ route: 'MANAGER', managerId: MGR_ID, hardwareSource: 'NON_BUDGET' })
            .expect(200);
        expect(hardwareCmd.approveAndStartWith).toHaveBeenCalled();

        // Invariants: cannot swap signed historical manager, relax site scope, or reuse inactive manager once unsigned
        flowCtx = recoveryCtx();
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/review`)
            .send({ route: 'MANAGER', managerId: ALT_MGR_ID, hardwareSource: 'NON_BUDGET' })
            .expect(400);

        actor = { ...actor, siteId: 'site-2' };
        flowCtx = recoveryCtx();
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/review`)
            .send({ route: 'MANAGER', managerId: MGR_ID, hardwareSource: 'NON_BUDGET' })
            .expect(403);

        actor = { ...actor, siteId: 'site-1' };
        flowCtx = { ...recoveryCtx(), signed: { manager: false, gm: false } };
        await request(app.getHttpServer())
            .post(`/request-flow/${TICKET_ID}/review`)
            .send({ route: 'MANAGER', managerId: MGR_ID, hardwareSource: 'NON_BUDGET' })
            .expect(400);
    });
});

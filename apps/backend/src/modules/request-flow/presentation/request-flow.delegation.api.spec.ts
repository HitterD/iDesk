import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../../auth/infrastructure/guards/jwt-auth.guard';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { DELEGATION_MESSAGES } from '../domain/eform-delegation';
import { ApproverDirectoryService } from '../services/approver-directory.service';
import { DevicesAccessService } from '../services/devices-access.service';
import { EformSignedUploadService } from '../services/eform-signed-upload.service';
import { FinalDocumentService } from '../services/final-document.service';
import { NasDraftService } from '../services/nas-draft.service';
import { RequestConfirmFlowService } from '../services/request-confirm-flow.service';
import { RequestDetailsEditService } from '../services/request-details-edit.service';
import { RequestDocumentNumberService } from '../services/request-document-number.service';
import { RequestDocumentRepairService } from '../services/request-document-repair.service';
import { RequestDocumentService } from '../services/request-document.service';
import { RequestFlowLegacyService } from '../services/request-flow-legacy.service';
import { RequestFlowQueryService } from '../services/request-flow-query.service';
import { RequestFlowReviewService } from '../services/request-flow-review.service';
import { RequestFlowService } from '../services/request-flow.service';
import { RequestFulfillFlowService } from '../services/request-fulfill-flow.service';
import { RequestInstallFlowService } from '../services/request-install-flow.service';
import { RequestItemsService } from '../services/request-items.service';
import { RequestProcurementFlowService } from '../services/request-procurement-flow.service';
import { RequestFlowController } from './request-flow.controller';

const ACTOR_ID = '11111111-2222-4333-8444-555555555555';
const TARGET_ID = '22222222-3333-4444-8555-666666666666';
const GM_ID = '7a1d2b9f-3c4e-4d5f-9a01-2b3c4d5e6f70';
const UNAUTHORIZED_ROLES: UserRole[] = [
    UserRole.USER,
    UserRole.AGENT,
    UserRole.AGENT_ADMIN,
    UserRole.AGENT_ORACLE,
    UserRole.AGENT_MOBILE_DEV,
    UserRole.MANAGER,
];

describe('RequestFlow delegated E-Form HTTP authorization (real ValidationPipe & RolesGuard)', () => {
    let app: INestApplication;
    let actor: { userId: string; role: UserRole; siteId: string | null; fullName: string };
    let userRepo: { findOne: jest.Mock; createQueryBuilder: jest.Mock };
    let eformPdf: { generatePdf: jest.Mock };
    let ticketCreate: { createTicketWithin: jest.Mock };
    let eformCreate: { createForTicket: jest.Mock };
    let nasDraftSubmit: jest.Mock;

    beforeAll(async () => {
        const qb: Record<string, jest.Mock> = {};
        for (const m of ['leftJoin', 'select', 'where', 'andWhere', 'addSelect', 'setParameter', 'orderBy', 'addOrderBy', 'limit']) {
            qb[m] = jest.fn(() => qb);
        }
        qb.getMany = jest.fn(async () => []);
        userRepo = {
            findOne: jest.fn(async ({ where }: any) => {
                if (where?.id === TARGET_ID) {
                    return {
                        id: TARGET_ID,
                        fullName: 'Rina Kirana',
                        email: 'rina@example.test',
                        role: UserRole.USER,
                        isActive: true,
                        siteId: 'site-bdg',
                        departmentId: 'dept-sales',
                        jobTitle: 'Manager Penjualan',
                        employeeId: '10999',
                        eformSignerMode: 'AUTO',
                        department: { name: 'Penjualan' },
                        site: { code: 'BDG', name: 'Bandung' },
                    };
                }
                if (where?.id === GM_ID) {
                    return { id: GM_ID, fullName: 'Sari Dewi', jobTitle: 'GM Operasional', isActive: true };
                }
                return null;
            }),
            createQueryBuilder: jest.fn(() => qb),
        };
        eformPdf = { generatePdf: jest.fn(async () => Buffer.from('%PDF-1.4')) };
        ticketCreate = {
            createTicketWithin: jest.fn(async (_c: string, _d: unknown, fill: any) => {
                const saved = { id: 't-del', ticketNumber: '020127-SLS-0001' };
                const manager = {
                    create: (_e: unknown, v: any) => ({ ...v }),
                    save: async (_e: unknown, v: any) => ({ id: 'row-1', ...v }),
                };
                await fill(manager, saved, { id: TARGET_ID, fullName: 'Rina Kirana', role: UserRole.USER });
                return saved;
            }),
        };
        eformCreate = { createForTicket: jest.fn(async () => ({ id: 'ef-del' })) };

        const flows = new RequestFlowService(ticketCreate as never, {} as never, eformCreate as never, userRepo as never);
        const approverDirectory = new ApproverDirectoryService(userRepo as never, {} as never);
        const signedUploads = new EformSignedUploadService({} as never, {} as never, {} as never, {} as never, eformPdf as never, userRepo as never);
        const nasDraftCtx = {
            flow: { id: 'flow-nas', ticketId: TARGET_ID, kind: 'EFORM', eformRequestId: 'ef-nas', route: 'NONE', documentVersion: 1 },
            ticket: { id: TARGET_ID, ticketNumber: '020127-SLS-0009', siteId: 'site-bdg', createdById: ACTOR_ID, status: 'IN_PROGRESS' },
            kind: 'EFORM',
            requesterId: TARGET_ID,
            requesterName: 'Rina Kirana',
            number: '',
            hardware: null,
            eform: { id: 'ef-nas', formType: EFormType.SYNOLOGY_NAS, status: 'DRAFT', approvalMode: 'IN_APP', requesterId: TARGET_ID, requesterName: 'Rina Kirana', proposedById: ACTOR_ID, sourceTicketId: TARGET_ID, termsAccepted: false, documentNumber: null },
            signed: { manager: false, gm: false },
            phase: 'other',
            step: null,
            approverId: null,
        };
        const nasTxMgr = {
            query: jest.fn(async () => [{ maxSeq: null }]),
            update: jest.fn(async () => undefined),
            create: jest.fn((_e: unknown, v: any) => ({ ...v })),
            save: jest.fn(async (_e: unknown, v: any) => ({ id: 'sig-1', ...v })),
        };
        const nasDrafts = new NasDraftService(
            { transaction: jest.fn(async (cb: any) => cb(nasTxMgr)) } as never,
            { load: jest.fn(async () => nasDraftCtx) } as never,
            { bump: jest.fn(async () => 2) } as never,
            { tellWithin: jest.fn(async () => async () => undefined) } as never,
            { tellIctOnNasSubmitted: jest.fn(async () => undefined) } as never,
            { releaseDeferred: jest.fn(async () => undefined) } as never,
            { emitActionItemsRefresh: jest.fn() } as never,
            { prepareSigningSnapshot: jest.fn(async () => ({ signatureData: 'data:image/png;base64,AAAA', source: 'draw', shouldSaveForNext: false })), commitSavedSignatureIfRequested: jest.fn(async () => false) } as never,
        );
        nasDraftSubmit = jest.spyOn(nasDrafts, 'submit') as unknown as jest.Mock;

        const mod = await Test.createTestingModule({
            controllers: [RequestFlowController],
            providers: [
                { provide: RequestFlowService, useValue: flows },
                { provide: ApproverDirectoryService, useValue: approverDirectory },
                { provide: EformSignedUploadService, useValue: signedUploads },
                { provide: NasDraftService, useValue: nasDrafts },
                ...([
                    RequestFlowReviewService, RequestDocumentService, RequestFlowQueryService,
                    RequestItemsService, RequestProcurementFlowService, RequestInstallFlowService,
                    RequestFulfillFlowService, RequestConfirmFlowService, RequestDocumentNumberService,
                    DevicesAccessService, RequestFlowLegacyService, RequestDetailsEditService,
                    FinalDocumentService, RequestDocumentRepairService,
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
            .compile();

        app = mod.createNestApplication();
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.init();
    });

    afterAll(async () => {
        await app?.close();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        actor = { userId: ACTOR_ID, role: UserRole.USER, siteId: 'site-spj', fullName: 'Nadia Kusuma' };
    });

    it.each(UNAUTHORIZED_ROLES)('returns 403 for %s across all 4 delegated endpoints', async (role) => {
        actor = { userId: ACTOR_ID, role, siteId: 'site-spj', fullName: 'Caller' };

        await request(app.getHttpServer())
            .get(`/request-flow/eform/signer-policy?requesterId=${TARGET_ID}`)
            .expect(403);

        await request(app.getHttpServer())
            .get(`/request-flow/eform/approver-options?q=gm&requesterId=${TARGET_ID}`)
            .expect(403);

        await request(app.getHttpServer())
            .post('/request-flow/eform/preview-pdf')
            .send({ formType: EFormType.VPN, requesterId: TARGET_ID, startDate: '2027-01-02', endDate: '2027-02-02' })
            .expect(403);

        await request(app.getHttpServer())
            .post('/request-flow/eform')
            .send({
                formType: EFormType.VPN,
                requesterId: TARGET_ID,
                requesterName: 'Rina Kirana',
                requesterDepartment: 'Penjualan',
                requesterJobTitle: 'Manager Penjualan',
                startDate: '2027-01-02',
                endDate: '2027-02-02',
                formData: { alasan: 'Dinas luar kota', kebutuhanAkses: 'Akses Jaringan Kantor' },
                termsAccepted: true,
                gm: { userId: GM_ID },
            })
            .expect(403);

        await request(app.getHttpServer())
            .post('/request-flow/eform')
            .send({
                formType: EFormType.SYNOLOGY_NAS,
                requesterId: TARGET_ID,
                requesterName: 'Rina Kirana',
                requesterDepartment: 'Penjualan',
                startDate: '2027-01-02',
                formData: { alasan: 'Akses folder' },
                termsAccepted: true,
            })
            .expect(403);

        expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();
        expect(eformPdf.generatePdf).not.toHaveBeenCalled();
    });

    it.each([UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT])('allows %s across all 4 delegated endpoints but refuses Synology NAS for another user', async (role) => {
        actor = { userId: ACTOR_ID, role, siteId: 'site-spj', fullName: 'Nadia Kusuma' };

        const policyRes = await request(app.getHttpServer())
            .get(`/request-flow/eform/signer-policy?requesterId=${TARGET_ID}`)
            .expect(200);
        expect(policyRes.body.policy).toBe('GM_ONLY');
        expect(policyRes.body.requester).toEqual({
            id: TARGET_ID,
            fullName: 'Rina Kirana',
            jobTitle: 'Manager Penjualan',
            department: 'Penjualan',
            site: 'BDG',
        });

        await request(app.getHttpServer())
            .get(`/request-flow/eform/approver-options?q=gm&requesterId=${TARGET_ID}`)
            .expect(200);

        await request(app.getHttpServer())
            .post('/request-flow/eform/preview-pdf')
            .send({ formType: EFormType.VPN, requesterId: TARGET_ID, startDate: '2027-01-02', endDate: '2027-02-02', gm: { userId: GM_ID } })
            .expect(200);

        const nas = { formType: EFormType.SYNOLOGY_NAS, requesterId: TARGET_ID, startDate: '2027-01-02' };
        const refusedPreview = await request(app.getHttpServer()).post('/request-flow/eform/preview-pdf').send(nas).expect(400);
        const refused = await request(app.getHttpServer())
            .post('/request-flow/eform')
            .send({ ...nas, requesterName: 'Rina Kirana', formData: { alasan: 'Akses folder' }, termsAccepted: false })
            .expect(400);
        expect([refusedPreview.body.message, refused.body.message]).toEqual([DELEGATION_MESSAGES.nasSelfOnly, DELEGATION_MESSAGES.nasSelfOnly]);
        expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();

        // The same person files it for themselves as before.
        await request(app.getHttpServer())
            .post('/request-flow/eform')
            .send({
                formType: EFormType.SYNOLOGY_NAS, requesterName: 'Nadia Kusuma', startDate: '2027-01-02',
                formData: { alasan: 'Akses folder' }, termsAccepted: true, signatureData: 'data:image/png;base64,AAAA',
            })
            .expect(201);
        expect(ticketCreate.createTicketWithin).toHaveBeenLastCalledWith(
            ACTOR_ID,
            expect.not.objectContaining({ requesterId: expect.anything() }),
            expect.any(Function),
        );

        await request(app.getHttpServer())
            .post('/request-flow/eform')
            .send({
                formType: EFormType.VPN,
                requesterId: TARGET_ID,
                requesterName: 'Rina Kirana',
                requesterDepartment: 'Penjualan',
                requesterJobTitle: 'Manager Penjualan',
                startDate: '2027-01-02',
                endDate: '2027-02-02',
                formData: { alasan: 'Dinas luar kota', kebutuhanAkses: 'Akses Jaringan Kantor' },
                termsAccepted: true,
                gm: { userId: GM_ID },
            })
            .expect(201);

        expect(ticketCreate.createTicketWithin).toHaveBeenCalledWith(
            ACTOR_ID,
            expect.objectContaining({ requesterId: TARGET_ID, category: 'E-Form/VPN' }),
            expect.any(Function),
        );
    });

    it('refuses POST /request-flow/:ticketId/nas-draft/submit for everyone: 403 for creator/ICT/others, 400 for the requester', async () => {
        const body = { termsAccepted: true, documentVersion: 1, signatureData: 'data:image/png;base64,AAAA', signatureSource: 'draw' };
        for (const role of [UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT, UserRole.AGENT_ADMIN, UserRole.MANAGER, UserRole.USER]) {
            actor = { userId: ACTOR_ID, role, siteId: 'site-bdg', fullName: 'Not Requester' };
            await request(app.getHttpServer())
                .post(`/request-flow/${TARGET_ID}/nas-draft/submit`)
                .send(body)
                .expect(403);
        }

        actor = { userId: TARGET_ID, role: UserRole.USER, siteId: 'site-bdg', fullName: 'Rina Kirana' };
        const res = await request(app.getHttpServer())
            .post(`/request-flow/${TARGET_ID}/nas-draft/submit`)
            .send(body)
            .expect(400);
        expect(res.body.message).toBe(DELEGATION_MESSAGES.nasDraftClosed);
        expect(nasDraftSubmit).toHaveBeenCalledTimes(7);
    });
});

import { BadRequestException, ConflictException, ForbiddenException, type ServiceUnavailableException } from '@nestjs/common';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestItem } from '../../hardware-request/domain/entities/hardware-request-item.entity';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestInstallFlowService } from './request-install-flow.service';

const IT: FlowActor = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'RM Bagastyo' };
const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const SIGNATURE = 'data:image/png;base64,AAAA';
const TRUNCATED_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

let uploadDir: string;
let prevUploadDir: string | undefined;

beforeAll(async () => {
    const sharp = require('sharp');
    const validJpeg: Buffer = await sharp({
        create: { width: 1, height: 1, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).jpeg().toBuffer();

    prevUploadDir = process.env.UPLOAD_DIR;
    uploadDir = mkdtempSync(join(tmpdir(), 'idesk-install-photo-'));
    mkdirSync(join(uploadDir, 'install'), { recursive: true });
    mkdirSync(join(uploadDir, 'request-scans'), { recursive: true });
    writeFileSync(join(uploadDir, 'install', 'a.jpg'), validJpeg);
    writeFileSync(join(uploadDir, 'x.jpg'), validJpeg);
    writeFileSync(join(uploadDir, 'truncated.jpg'), TRUNCATED_JPEG);
    writeFileSync(join(uploadDir, 'fake.png'), Buffer.from('%PDF-1.4 fake image'));
    writeFileSync(join(uploadDir, 'doc.pdf'), Buffer.from('%PDF-1.4 document'));
    writeFileSync(join(uploadDir, 'request-scans', 'secret.jpg'), validJpeg);
    process.env.UPLOAD_DIR = uploadDir;
});

afterAll(() => {
    if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = prevUploadDir;
    rmSync(uploadDir, { recursive: true, force: true });
});

const unit = (id: string, over: Partial<HardwareRequestItem> = {}): HardwareRequestItem => ({
    id, requestId: 'hr-1', quantity: 1, deliveryStatus: 'ARRIVED', procurementDecision: 'APPROVED', categorySnapshot: { name: 'Laptop A' }, ...over,
}) as HardwareRequestItem;

function context(items: HardwareRequestItem[], status: string = RequestStatus.INSTALLATION, hardwareSource: string | null = null): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: 'HARDWARE', route: 'MANAGER', hardwareSource, returnedReason: null, documentVersion: 4 } as never,
        ticket: { id: TID, ticketNumber: '221126-QC-0035', siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
        kind: 'HARDWARE', requesterId: 'req-1', requesterName: 'Leony', number: 'HR-2026-0042',
        hardware: { id: 'hr-1', siteId: 'site-1', requestNumber: 'HR-2026-0042', recipientName: 'Leony', status, items } as never,
        eform: null, signed: { manager: true, gm: false }, phase: 'other', step: null, approverId: null,
    };
}

function setup(ctx: FlowContext, openSchedules = 1, installedItemIds: string[] = []) {
    const repoMap = {
        HardwareRequest: { findOne: jest.fn(async () => ({ ...ctx.hardware })), save: jest.fn(async (v: unknown) => v) },
        HardwareRequestActivity: { create: jest.fn((v: unknown) => v), save: jest.fn(async (v: unknown) => v) },
    };
    const manager = {
        find: jest.fn(async (entity: unknown) => entity === HardwareRequestItem ? ctx.hardware?.items ?? [] : installedItemIds.map((itemId) => ({ itemId }))),
        findOne: jest.fn(async (_entity: unknown): Promise<unknown> => null),
        save: jest.fn(async (_e: unknown, v: unknown) => v),
        create: jest.fn((_e: unknown, v: unknown) => v),
        count: jest.fn(async () => openSchedules),
        update: jest.fn(async () => ({})),
        getRepository: jest.fn((entity: { name?: string }) =>
            entity?.name === HardwareRequest.name ? repoMap.HardwareRequest : repoMap.HardwareRequestActivity,
        ),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) };
    const reader = { load: jest.fn(async () => ctx) };
    const assets = { createAssetsWith: jest.fn(async (..._args: unknown[]): Promise<void> => undefined) };
    const schedules = { completeWith: jest.fn(async () => undefined) };
    const finishAnnounce = jest.fn();
    const hardware = {
        completeInstallationWith: jest.fn(async () => ({ id: 'hr-1', status: RequestStatus.AWAITING_USER_CONFIRMATION })), announceInstallCompleted: jest.fn(),
        confirmInstallationWith: jest.fn(async (..._args: unknown[]) => ({ saved: { id: 'hr-1', status: RequestStatus.COMPLETED }, announce: finishAnnounce })),
    };
    const documents = { bump: jest.fn(async () => 5) };
    const stepper = { tell: jest.fn(async () => undefined), tellWithin: jest.fn(async (..._args: unknown[]) => async () => undefined) };
    const service = new RequestInstallFlowService(dataSource as never, reader as never, assets as never, schedules as never, hardware as never, documents as never, stepper as never);
    return { service, manager, assets, schedules, hardware, documents, stepper, finishAnnounce };
}

const dto = (assets: { itemId: string; code: string }[], over: object = {}) => ({
    assets,
    signatureData: SIGNATURE,
    photoUrl: '/uploads/install/a.jpg',
    notes: 'Perangkat sudah terpasang dan diuji coba normal.',
    ...over,
});

describe('RequestInstallFlowService.installDone from "Resolved" (complete)', () => {
    it('skips the requester confirmation: request completed, FIN revision, skip recorded, ticket RESOLVED', async () => {
        const { service, manager, hardware, documents, stepper, finishAnnounce } = setup(context([unit('a')]));

        const result = await service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { complete: true }));

        expect(hardware.confirmInstallationWith).toHaveBeenCalledWith(manager, 'hr-1', 'it-1', { kind: 'ACCEPT_AS_IS', comments: expect.stringContaining('Konfirmasi pemohon dilewati') }, true);
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'FIN', expect.stringContaining('Final'), 'it-1', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            target: TicketStatus.RESOLVED, text: expect.stringContaining('Konfirmasi pemohon dilewati'),
        }));
        expect(finishAnnounce).toHaveBeenCalled();
        expect(hardware.announceInstallCompleted).not.toHaveBeenCalled();
        expect(result.status).toBe(RequestStatus.COMPLETED);
    });
});

describe('RequestInstallFlowService.installDone', () => {
    it('install-done requires one unique asset code per arrived unit', async () => {
        const { service, assets } = setup(context([unit('a'), unit('b'), unit('c', { deliveryStatus: 'PENDING' })]));

        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }])))
            .rejects.toThrow(new BadRequestException('Setiap barang yang sudah tiba harus punya satu kode aset'));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }, { itemId: 'b', code: 'AST-0001' }])))
            .rejects.toThrow(new ConflictException('Kode aset AST-0001 sudah dipakai'));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }, { itemId: 'b', code: 'AST-0002' }, { itemId: 'c', code: 'AST-0003' }])))
            .rejects.toThrow(new BadRequestException('Barang belum tiba atau bukan bagian permintaan ini'));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }, { itemId: 'a', code: 'AST-0002' }, { itemId: 'b', code: 'AST-0003' }])))
            .rejects.toThrow(new BadRequestException('Setiap barang yang sudah tiba harus punya satu kode aset'));
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
    });

    it('a code already used elsewhere refuses the whole report', async () => {
        const { service, assets, stepper, hardware } = setup(context([unit('a')]));
        assets.createAssetsWith.mockRejectedValueOnce(new ConflictException('Kode aset AST-0001 sudah dipakai'));

        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }]))).rejects.toThrow('Kode aset AST-0001 sudah dipakai');
        expect(hardware.announceInstallCompleted).not.toHaveBeenCalled();
        expect(stepper.tell).not.toHaveBeenCalled();
    });

    it('registers the assets, completes the installation, signs as ICT and hands the ticket to the requester', async () => {
        const { service, manager, assets, schedules, hardware, documents, stepper } = setup(context([unit('a'), unit('b')]));

        const result = await service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }, { itemId: 'b', code: 'AST-0002' }], { photoUrl: '/uploads/x.jpg' }));

        expect(assets.createAssetsWith).toHaveBeenCalledWith(manager, 'hr-1', [{ itemId: 'a', barcode: 'AST-0001' }, { itemId: 'b', barcode: 'AST-0002' }], 'it-1');
        expect(schedules.completeWith).toHaveBeenCalledWith(manager, 'hr-1', 'it-1');
        expect(hardware.completeInstallationWith).toHaveBeenCalledWith(manager, 'hr-1', 'it-1');
        const activities = manager.save.mock.calls.filter(([e]) => e === HardwareRequestActivity).map(([, row]) => row as { metadata: Record<string, unknown>; action: string });
        expect(activities.find((a) => a.metadata.step === 'ICT')).toMatchObject({
            action: 'UPDATED', metadata: { step: 'ICT', signerId: 'it-1', signerName: 'RM Bagastyo', how: 'digital', signature: SIGNATURE },
        });
        expect(activities.find((a) => a.metadata.change === 'ASSETS_REGISTERED')).toMatchObject({ metadata: { count: 2, photoUrl: '/uploads/x.jpg' } });
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', 'TTD teknisi — 2 aset tercatat', 'it-1', manager);
        expect(hardware.announceInstallCompleted).toHaveBeenCalledWith(expect.objectContaining({ id: 'hr-1' }), 'it-1');
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            actorId: 'it-1', phase: 'INSTALLED', target: TicketStatus.RESOLVED, text: 'Pemasangan selesai — menunggu Leony mengecek',
        }));
        expect(result).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 2 });
    });

    it('a ticket that cannot take the step rolls the whole report back: no assets, no half-finished request', async () => {
        const { service, stepper, hardware } = setup(context([unit('a')]));
        stepper.tellWithin.mockRejectedValueOnce(new Error('Status tiket berubah'));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }]))).rejects.toThrow('Status tiket berubah');
        expect(hardware.announceInstallCompleted).not.toHaveBeenCalled();
        expect(stepper.tell).not.toHaveBeenCalled();
    });

    it('a redo after an issue: units that already have an asset need no new code, only the units without one do', async () => {
        const { service, assets } = setup(context([unit('a'), unit('b')]), 1, ['a']);
        await service.installDone(IT, TID, dto([{ itemId: 'b', code: 'AST-0002' }]));
        expect(assets.createAssetsWith).toHaveBeenCalledWith(expect.anything(), 'hr-1', [{ itemId: 'b', barcode: 'AST-0002' }], 'it-1');
    });

    it('a redo where every unit already has its asset registers nothing and still completes', async () => {
        const { service, assets, hardware } = setup(context([unit('a')]), 1, ['a']);
        await service.installDone(IT, TID, dto([]));
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
        expect(hardware.completeInstallationWith).toHaveBeenCalled();
    });

    it('a new code for a unit that already has an asset is refused (it would register the unit twice)', async () => {
        const { service, assets } = setup(context([unit('a')]), 1, ['a']);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0009' }]))).rejects.toThrow('sudah punya aset');
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
    });

    it('a first report with no code at all is still refused', async () => {
        await expect(setup(context([unit('a')])).service.installDone(IT, TID, dto([]))).rejects.toThrow('Setiap barang yang sudah tiba harus punya satu kode aset');
    });

    it('never puts the signature into the result', async () => {
        const { service } = setup(context([unit('a')]));
        const result = await service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }]));
        expect(JSON.stringify(result)).not.toContain('base64');
    });

    it('only a processor may report, and only while installing with an agreed schedule', async () => {
        await expect(setup(context([unit('a')])).service.installDone({ ...IT, role: UserRole.USER }, TID, dto([{ itemId: 'a', code: 'AST-0001' }])))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context([unit('a')], RequestStatus.AWAITING_DELIVERY)).service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }])))
            .rejects.toThrow('Permintaan ini tidak sedang dalam tahap pemasangan');
        await expect(setup(context([unit('a')]), 0).service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }])))
            .rejects.toThrow('Permintaan ini tidak sedang dalam tahap pemasangan');
    });

    it('refuses another site', async () => {
        const { service } = setup(context([unit('a')]));
        await expect(service.installDone({ ...IT, siteId: 'site-2' }, TID, dto([{ itemId: 'a', code: 'AST-0001' }]))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('requires valid uploaded handover image photoUrl (rejects empty, external links, missing files, spoofed bytes, and private folders)', async () => {
        const { service } = setup(context([unit('a')]));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '' })))
            .rejects.toThrow(new BadRequestException('Foto serah terima wajib diunggah'));
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: 'https://evil.example.com/a.jpg' })))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '/uploads/missing.jpg' })))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '/uploads/fake.png' })))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '/uploads/truncated.jpg' })))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '/uploads/doc.pdf' })))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { photoUrl: '/uploads/request-scans/secret.jpg' })))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it('fails closed with ServiceUnavailableException and a safe log (no path leak) when sharp is unavailable for handover photo verification', async () => {
        let IsolatedService!: typeof RequestInstallFlowService;
        let IsolatedCommon!: typeof import('@nestjs/common');
        jest.isolateModules(() => {
            jest.doMock('sharp', () => {
                throw new Error('Cannot find sharp binary at /app/node_modules/sharp');
            });
            IsolatedCommon = require('@nestjs/common');
            ({ RequestInstallFlowService: IsolatedService } = require('./request-install-flow.service'));
        });
        jest.dontMock('sharp');
        const logErr = jest.spyOn(IsolatedCommon.Logger.prototype, 'error').mockImplementation(() => undefined);

        const ctx = context([unit('a')]);
        const manager = { find: jest.fn(async () => []), save: jest.fn(), create: jest.fn(), count: jest.fn(async () => 1), update: jest.fn(), getRepository: jest.fn() };
        const svc = new IsolatedService(
            { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) } as never,
            { load: jest.fn(async () => ctx) } as never,
            { createAssetsWith: jest.fn() } as never,
            { completeWith: jest.fn() } as never,
            { completeInstallationWith: jest.fn(), announceInstallCompleted: jest.fn(), confirmInstallationWith: jest.fn() } as never,
            { bump: jest.fn() } as never,
            { tell: jest.fn(), tellWithin: jest.fn() } as never,
        );
        const svcLogErr = jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined);

        let thrown: unknown;
        try {
            try {
                await svc.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }]));
            } catch (err) {
                thrown = err;
            }

            expect(thrown).toBeInstanceOf(IsolatedCommon.ServiceUnavailableException);
            const message = (thrown as ServiceUnavailableException).message;
            expect(message).toContain('foto serah terima');
            expect(message).not.toContain('sharp');
            expect(message).not.toContain(uploadDir);
            expect(svcLogErr).toHaveBeenCalledWith('Handover photo verification failed closed: image validator unavailable');
            for (const call of [...svcLogErr.mock.calls, ...logErr.mock.calls]) {
                expect(call.join(' ')).not.toContain(uploadDir);
                expect(call.join(' ')).not.toContain('a.jpg');
                expect(call.join(' ')).not.toContain('/app/node_modules');
            }
        } finally {
            svcLogErr.mockRestore();
            logErr.mockRestore();
        }
    });

    it('lets any other ICT in the same site finish an installation and records their identity (#6)', async () => {
        const otherIct: FlowActor = { userId: 'it-2', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'Siti ICT' };
        const { service, manager, assets, schedules, hardware, documents, stepper } = setup(context([unit('a')]));

        await service.installDone(otherIct, TID, dto([{ itemId: 'a', code: 'AST-0001' }]));

        expect(assets.createAssetsWith).toHaveBeenCalledWith(manager, 'hr-1', [{ itemId: 'a', barcode: 'AST-0001' }], 'it-2');
        expect(schedules.completeWith).toHaveBeenCalledWith(manager, 'hr-1', 'it-2');
        expect(hardware.completeInstallationWith).toHaveBeenCalledWith(manager, 'hr-1', 'it-2');
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', expect.any(String), 'it-2', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            actorId: 'it-2',
        }));
    });

    it('uses saved signature snapshot, saves on request, emits history source and audits install-done with IP', async () => {
        const ctx = context([unit('a')]);
        const { manager, assets, schedules, hardware, documents, stepper } = setup(ctx);
        const userSignatures = {
            prepareSigningSnapshot: jest.fn(async () => ({ signatureData: SIGNATURE, source: 'saved' as const, shouldSaveForNext: false })),
            commitSavedSignatureIfRequested: jest.fn(async () => false),
        };
        const audit = { logAsync: jest.fn() };
        const svc = new RequestInstallFlowService(
            { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) } as never,
            { load: jest.fn(async () => ctx) } as never,
            assets as never, schedules as never, hardware as never, documents as never, stepper as never,
            userSignatures as never, audit as never,
        );
        const req = { ip: '10.20.30.40' } as any;

        await svc.installDone(IT, TID, { assets: [{ itemId: 'a', code: 'AST-0001' }], photoUrl: '/uploads/install/a.jpg', notes: 'Unit terpasang dengan TTD tersimpan', useSavedSignature: true, signatureSource: 'saved' } as any, req);

        expect(userSignatures.prepareSigningSnapshot).toHaveBeenCalledWith(expect.objectContaining({ userId: 'it-1', useSavedSignature: true }));
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            signatureSource: 'saved',
            resolutionNote: 'Unit terpasang dengan TTD tersimpan',
        }));
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'it-1',
            request: req,
            newValue: expect.objectContaining({ signatureSource: 'saved', savedForNext: false }),
        }));
    });
});

describe('RequestInstallFlowService.installDone direct handover from schedule (IT_STOCK) (#5)', () => {
    it('allows direct handover from schedule phase for IT_STOCK, records skipped schedule & transitions to AWAITING_USER_CONFIRMATION', async () => {
        const ctx = context([unit('a')], RequestStatus.INSTALLATION, 'IT_STOCK');
        const { service, manager, assets, schedules, hardware, documents, stepper } = setup(ctx, 0);

        const result = await service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }]));

        expect(result).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
        expect(assets.createAssetsWith).toHaveBeenCalledWith(manager, 'hr-1', [{ itemId: 'a', barcode: 'AST-0001' }], 'it-1');
        expect(schedules.completeWith).not.toHaveBeenCalled();
        expect(hardware.completeInstallationWith).not.toHaveBeenCalled();
        expect(manager.update).toHaveBeenCalledWith(InstallationSchedule, expect.anything(), expect.anything());
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', expect.stringContaining('jadwal dilewati'), 'it-1', manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            phase: 'INSTALLED',
            target: TicketStatus.RESOLVED,
            text: expect.stringContaining('Diserahkan langsung (jadwal dilewati)'),
            handoverDetails: expect.objectContaining({
                directHandover: true,
                photoUrl: '/uploads/install/a.jpg',
                items: [{ name: 'Laptop A', quantity: 1, codes: ['AST-0001'] }],
            }),
        }));
    });

    it.each(['ANNUAL_BUDGET', 'NON_BUDGET', null] as const)(
        'rejects direct handover from schedule phase when hardwareSource is %s',
        async (source) => {
            const ctx = context([unit('a')], RequestStatus.INSTALLATION, source);
            const { service } = setup(ctx, 0);
            await expect(service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }])))
                .rejects.toThrow('Permintaan ini tidak sedang dalam tahap pemasangan');
        },
    );

    it('preserves requester confirmation on direct handover even when complete: true is sent', async () => {
        const ctx = context([unit('a')], RequestStatus.INSTALLATION, 'IT_STOCK');
        const { service, manager, hardware, documents, stepper } = setup(ctx, 0);

        const result = await service.installDone(IT, TID, dto([{ itemId: 'a', code: 'AST-0001' }], { complete: true }));

        expect(result).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
        expect(hardware.confirmInstallationWith).not.toHaveBeenCalled();
        expect(documents.bump).not.toHaveBeenCalledWith('flow-1', 'FIN', expect.anything(), expect.anything(), expect.anything());
        expect(hardware.announceInstallCompleted).toHaveBeenCalledWith(expect.objectContaining({ id: 'hr-1' }), 'it-1');
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
            target: TicketStatus.RESOLVED,
            text: expect.stringContaining('Diserahkan langsung (jadwal dilewati)'),
        }));
    });
});

describe('RequestInstallFlowService.installDone accessories (hotfix resolve dialog)', () => {
    const accessory = (id: string) => unit(id, { categorySnapshot: { name: 'Soft Case Tab Samsung A7', category: 'ACCESSORY' } as never });
    const run = (items: HardwareRequestItem[], body: Record<string, unknown>, actor = IT) => {
        const ctx = context(items, RequestStatus.INSTALLATION, 'IT_STOCK');
        const { service, assets } = setup(ctx, 0);
        return { assets, result: service.installDone(actor, TID, { assets: [], withoutRequester: true, notes: 'sudah diberikan casing', ...body } as never) };
    };

    it('an accessory resolves without any asset code', async () => {
        const { result, assets } = run([accessory('a')], {});
        await expect(result).resolves.toMatchObject({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 0 });
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
    });

    it('an ordinary asset still needs its code', async () => {
        const { result } = run([unit('a')], {});
        await expect(result).rejects.toThrow('Setiap barang yang sudah tiba harus punya satu kode aset');
    });

    it('a mixed request needs codes only for the asset-tracked unit', async () => {
        const { result, assets } = run([accessory('a'), unit('b')], { assets: [{ itemId: 'b', code: 'AST-0777' }] });
        await expect(result).resolves.toMatchObject({ assets: 1 });
        expect(assets.createAssetsWith).toHaveBeenCalledWith(expect.anything(), 'hr-1', [{ itemId: 'b', barcode: 'AST-0777' }], 'it-1');
    });

    it('notes under 5 characters are refused even for an accessory', async () => {
        const { result } = run([accessory('a')], { notes: 'ok' });
        await expect(result).rejects.toThrow('Keterangan penyelesaian wajib diisi');
    });

    it('a different site is refused with 403', async () => {
        const { result } = run([accessory('a')], {}, { ...IT, siteId: 'site-2', role: 'AGENT' } as never);
        await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    });
});

describe('RequestInstallFlowService.installDone "tanpa kode aset" (hotfix 2)', () => {
    const other = (id: string, category: string | undefined = 'OTHER') => unit(id, { categorySnapshot: { name: 'Soft Case Tab Samsung A7', category } as never });
    const run = (items: HardwareRequestItem[], body: Record<string, unknown>, actor = IT) => {
        const { service, assets, manager } = setup(context(items, RequestStatus.INSTALLATION, 'IT_STOCK'), 0);
        return { assets, manager, result: service.installDone(actor, TID, { assets: [], withoutRequester: true, notes: 'sudah diberikan casing', ...body } as never) };
    };

    it('an OTHER unit without code is refused until it is marked as having none', async () => {
        await expect(run([other('a')], {}).result).rejects.toThrow('Setiap barang yang sudah tiba harus punya satu kode aset');
    });

    it('an OTHER unit marked as having no code resolves, registers no asset and leaves a trail', async () => {
        const { result, assets, manager } = run([other('a')], { noAssetItemIds: ['a'] });
        await expect(result).resolves.toMatchObject({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 0 });
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
        const trail = manager.save.mock.calls.map(([, row]) => row).find((row: any) => row?.metadata?.change === 'ASSETS_REGISTERED') as any;
        expect(trail.metadata.noAssetUnits).toEqual(['Soft Case Tab Samsung A7']);
    });

    it('a unit without category may be waived as well', async () => {
        await expect(run([other('a', undefined)], { noAssetItemIds: ['a'] }).result).resolves.toMatchObject({ assets: 0 });
    });

    it.each(['LAPTOP', 'DESKTOP', 'MONITOR', 'NETWORK'])('%s cannot be waived (409)', async (category) => {
        await expect(run([other('a', category)], { noAssetItemIds: ['a'] }).result).rejects.toBeInstanceOf(ConflictException);
    });

    it('an OTHER unit that has a code still registers its asset', async () => {
        const { result, assets } = run([other('a')], { assets: [{ itemId: 'a', code: 'AST-0100' }] });
        await expect(result).resolves.toMatchObject({ assets: 1 });
        expect(assets.createAssetsWith).toHaveBeenCalled();
    });

    it('waiving a unit that also got a code is refused', async () => {
        await expect(run([other('a')], { assets: [{ itemId: 'a', code: 'AST-0100' }], noAssetItemIds: ['a'] }).result).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a different site is refused with 403', async () => {
        await expect(run([other('a')], { noAssetItemIds: ['a'] }, { ...IT, siteId: 'site-2', role: 'AGENT' } as never).result).rejects.toBeInstanceOf(ForbiddenException);
    });
});

describe('RequestInstallFlowService.installDone withoutRequester mode (BIGIS #42)', () => {
    it.each(['ANNUAL_BUDGET', 'NON_BUDGET', 'IT_STOCK', null] as const)(
        'resolves in schedule phase for hardwareSource=%s without photo/signature, keeps requester confirmation active, cancels schedules, and records chat + audit',
        async (source) => {
            const ctx = context([unit('a')], RequestStatus.INSTALLATION, source);
            const { service, manager, assets, schedules, hardware, documents, stepper } = setup(ctx, 0);
            const audit = { logAsync: jest.fn() };
            const svc = new RequestInstallFlowService(
                { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) } as never,
                { load: jest.fn(async () => ctx) } as never,
                assets as never, schedules as never, hardware as never, documents as never, stepper as never,
                undefined, audit as never,
            );

            const result = await svc.installDone(IT, TID, {
                assets: [{ itemId: 'a', code: 'AST-0100' }],
                withoutRequester: true,
                notes: 'Perangkat sudah dipasang di meja pemohon',
                complete: true,
            });

            expect(result).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
            expect(assets.createAssetsWith).toHaveBeenCalledWith(manager, 'hr-1', [{ itemId: 'a', barcode: 'AST-0100' }], 'it-1');
            expect(schedules.completeWith).not.toHaveBeenCalled();
            expect(hardware.confirmInstallationWith).not.toHaveBeenCalled();
            expect(manager.update).toHaveBeenCalledWith(
                InstallationSchedule,
                expect.objectContaining({ requestId: 'hr-1' }),
                { status: InstallStatus.CANCELLED },
            );
            expect(hardware.announceInstallCompleted).toHaveBeenCalledWith(expect.objectContaining({ id: 'hr-1' }), 'it-1');
            expect(stepper.tellWithin).toHaveBeenCalledWith(manager, expect.anything(), expect.objectContaining({
                actorId: 'it-1',
                phase: 'INSTALLED',
                target: TicketStatus.RESOLVED,
                reason: 'Perangkat sudah dipasang di meja pemohon',
                text: 'Diselesaikan ICT tanpa respons pemohon: Perangkat sudah dipasang di meja pemohon',
                handoverDetails: expect.objectContaining({
                    withoutRequester: true,
                    notes: 'Perangkat sudah dipasang di meja pemohon',
                    items: [{ name: 'Laptop A', quantity: 1, codes: ['AST-0100'] }],
                }),
            }));
            expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
                userId: 'it-1',
                newValue: expect.objectContaining({
                    withoutRequester: true,
                    notes: 'Perangkat sudah dipasang di meja pemohon',
                    confirmationSkipped: false,
                }),
            }));
        },
    );

    it('allows withoutRequester on CONFIRMED (unstarted) schedule and rejects when IN_PROGRESS', async () => {
        const ctxConfirmed = context([unit('a')], RequestStatus.INSTALLATION, 'NON_BUDGET');
        const sConfirmed = setup(ctxConfirmed, 1);
        (sConfirmed.manager as any).findOne = jest.fn(async () => null); // no IN_PROGRESS schedule
        await expect(sConfirmed.service.installDone(IT, TID, {
            assets: [{ itemId: 'a', code: 'AST-0200' }],
            withoutRequester: true,
            notes: 'Pemohon tidak hadir pada jadwal disepakati',
        })).resolves.toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });

        const ctxRunning = context([unit('a')], RequestStatus.INSTALLATION, 'NON_BUDGET');
        const sRunning = setup(ctxRunning, 1);
        (sRunning.manager as any).findOne = jest.fn(async () => ({ id: 'sch-1', status: InstallStatus.IN_PROGRESS }));
        await expect(sRunning.service.installDone(IT, TID, {
            assets: [{ itemId: 'a', code: 'AST-0200' }],
            withoutRequester: true,
            notes: 'Sudah berjalan',
        })).rejects.toThrow('Pemasangan sudah dimulai');
    });

    it.each([RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW, RequestStatus.APPROVED, RequestStatus.PROCUREMENT, RequestStatus.AWAITING_DELIVERY])(
        'rejects withoutRequester in non-schedule/non-install status %s',
        async (status) => {
            const ctx = context([unit('a')], status, 'NON_BUDGET');
            const { service } = setup(ctx, 0);
            await expect(service.installDone(IT, TID, {
                assets: [{ itemId: 'a', code: 'AST-0300' }],
                withoutRequester: true,
                notes: 'Keterangan valid',
            })).rejects.toThrow(ConflictException);
        },
    );

    it('rejects non-ICT, different site, empty notes, and missing asset codes', async () => {
        const ctx = context([unit('a')], RequestStatus.INSTALLATION, 'NON_BUDGET');
        const { service } = setup(ctx, 0);

        await expect(service.installDone({ ...IT, role: UserRole.USER }, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }], withoutRequester: true, notes: 'Keterangan valid',
        })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.installDone({ ...IT, role: UserRole.ADMIN, siteId: 'site-2' }, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }], withoutRequester: true, notes: 'Keterangan valid',
        })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.installDone({ ...IT, role: UserRole.AGENT, siteId: 'site-2' }, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }], withoutRequester: true, notes: 'Keterangan valid',
        })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.installDone(IT, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }], withoutRequester: true, notes: '   ',
        })).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.installDone(IT, TID, {
            assets: [], withoutRequester: true, notes: 'Keterangan valid',
        })).rejects.toThrow('Setiap barang yang sudah tiba harus punya satu kode aset');
    });

    it('leaves an installation with pending items available for the remaining delivery', async () => {
        const ctx = context([unit('a'), unit('b', { deliveryStatus: 'PENDING' })], RequestStatus.INSTALLATION, 'NON_BUDGET');
        const { service, manager, assets, stepper } = setup(ctx, 0);
        await expect(service.installDone(IT, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }], withoutRequester: true, notes: 'Keterangan valid',
        })).rejects.toThrow('Tunggu barang yang masih belum tiba');
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
        expect(manager.update).not.toHaveBeenCalled();
        expect(stepper.tellWithin).not.toHaveBeenCalled();
    });

    it('is idempotent on double submit after already completing withoutRequester', async () => {
        const ctx = context([unit('a')], RequestStatus.AWAITING_USER_CONFIRMATION, 'NON_BUDGET');
        const { service, manager, assets, stepper } = setup(ctx, 0);
        (manager as any).findOne = jest.fn(async () => ({ metadata: { withoutRequester: true } }));

        const res = await service.installDone(IT, TID, {
            assets: [{ itemId: 'a', code: 'AST-0301' }],
            withoutRequester: true,
            notes: 'Keterangan valid',
        });

        expect(res).toEqual({ status: RequestStatus.AWAITING_USER_CONFIRMATION, assets: 1 });
        expect(assets.createAssetsWith).not.toHaveBeenCalled();
        expect(stepper.tellWithin).not.toHaveBeenCalled();
    });
});

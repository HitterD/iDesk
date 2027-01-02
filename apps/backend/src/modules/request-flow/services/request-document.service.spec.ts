import { approvalPdfSlots } from '../pdf/approval-pdf-slots';
import { readFinalPdf, storeFinalPdf } from '../pdf/final-pdf-store';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { signedSlots } from '../domain/hardware-signatures';
import { renderHardwareRequestPdf } from '../pdf/hardware-request-pdf';
import { RequestDocumentService } from './request-document.service';

jest.mock('../pdf/final-pdf-store');

function setup(latest?: { version: number }) {
    const manager = {
        findOne: jest.fn(async (entity: unknown) => (entity === RequestDocumentRevision ? latest ?? null : { id: 'flow-1', ticketId: 't-1' })),
        find: jest.fn(async () => []),
        create: jest.fn((_e: unknown, v: unknown) => v),
        save: jest.fn(async (_e: unknown, v: unknown) => v),
        update: jest.fn(async () => undefined),
    };
    const ctx = {
        flow: { id: 'flow-1', documentVersion: 3, route: 'MANAGER', hardwareSource: 'IT_STOCK', managerId: 'mgr-1', gmId: null },
        ticket: { id: 't-1', ticketNumber: '221126-QC-0035', siteId: 'site-1', userId: 'req-1' },
        requesterId: 'req-1', requesterName: 'Leony',
        hardware: { id: 'hr-1', requestNumber: 'HR-2026-0042', createdAt: new Date('2026-11-22'), division: 'QC', justification: 'Staf baru', items: [
            { categorySnapshot: { name: 'Laptop', customFields: {} }, notes: null, quantity: 1 },
            { categorySnapshot: { name: 'Laptop', customFields: {} }, notes: null, quantity: 1 },
        ] },
        eform: null,
    };
    const eformRepo = { findOne: jest.fn(async () => ({ id: 'ef-1' })) };
    const dataSource = { manager: { find: jest.fn(async () => []), findOne: jest.fn(async (): Promise<{ finalPdfName: string } | null> => null), getRepository: () => eformRepo } };
    const reader = { load: jest.fn(async () => ctx), snapshot: (work: (m: unknown) => unknown) => work(dataSource.manager) };
    const eformPdf = { generatePdf: jest.fn(async () => Buffer.from('%PDF')) };
    const service = new RequestDocumentService(dataSource as never, reader as never, eformPdf as never, {} as never, {} as never, { log: jest.fn(), logAsync: jest.fn() } as never);
    return { service, manager, ctx, eformPdf, dataSource };
}

describe('RequestDocumentService.bump', () => {
    it('adds the next version and keeps the flow in sync', async () => {
        const { service, manager } = setup({ version: 3 });
        await expect(service.bump('flow-1', 'DIG', 'TTD Atasan', 'u-1', manager as never)).resolves.toBe(4);
        expect(manager.save).toHaveBeenCalledWith(RequestDocumentRevision, { flowId: 'flow-1', version: 4, kind: 'DIG', label: 'TTD Atasan', actorId: 'u-1' });
        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow-1' }, { documentVersion: 4 });
    });

    it('starts at version 1 when there is no revision yet', async () => {
        const { service, manager } = setup();
        await expect(service.bump('flow-1', 'GEN', 'x', null, manager as never)).resolves.toBe(1);
    });
});

describe('RequestDocumentService.renderPdf', () => {
    const viewer = { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' };

    it('renders a hardware PDF of the latest version with the ticket-number QR file name', async () => {
        const { service } = setup();
        const { buffer, fileName } = await service.renderPdf(viewer, 't-1');
        expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
        expect(fileName).toBe('221126-QC-0035_v3.pdf');
    });

    it('lets processors and MANAGER open it, but not AGENT_ORACLE or an unrelated USER', async () => {
        const { service } = setup();
        await expect(service.renderPdf({ userId: 'x', role: UserRole.AGENT, siteId: 'site-1' }, 't-1')).resolves.toBeDefined();
        await expect(service.renderPdf({ userId: 'x', role: UserRole.MANAGER, siteId: 'site-2' }, 't-1')).resolves.toBeDefined();
        await expect(service.renderPdf({ userId: 'x', role: UserRole.AGENT_ORACLE, siteId: 'site-1' }, 't-1')).rejects.toThrow(ForbiddenException);
        await expect(service.renderPdf({ userId: 'x', role: UserRole.USER, siteId: 'site-1' }, 't-1')).rejects.toThrow(ForbiddenException);
    });

    it('refuses an unknown version and strangers', async () => {
        const { service } = setup();
        await expect(service.renderPdf(viewer, 't-1', 9)).rejects.toThrow(BadRequestException);
        await expect(service.renderPdf({ ...viewer, userId: 'x' }, 't-1')).rejects.toThrow(ForbiddenException);
    });

    it('refuses a historical version: no snapshot is kept, so it would show current data under an old QR', async () => {
        const { service } = setup();
        await expect(service.renderPdf(viewer, 't-1', 2)).rejects.toThrow(ConflictException);
        await expect(service.renderPdf(viewer, 't-1', 3)).resolves.toBeDefined();
    });

    it('passes the QR text and version to the e-form PDF', async () => {
        const { service, ctx, eformPdf } = setup();
        Object.assign(ctx, { hardware: null, eform: { id: 'ef-1' } });
        await service.renderPdf(viewer, 't-1', 3);
        expect(eformPdf.generatePdf).toHaveBeenCalledWith({ id: 'ef-1' }, undefined, { qrText: '221126-QC-0035/v3', version: 3 }, expect.anything());
    });
});

describe('hardware document', () => {
    it('renders four signature slots, items and a QR footer', async () => {
        const buffer = await renderHardwareRequestPdf({
            ticketNumber: '221126-QC-0035', requestNumber: 'HR-1', version: 2, createdAt: new Date(), requesterName: 'Leony', division: 'QC',
            justification: 'Staf baru', sourceLabel: 'Stok IT', routeLabel: 'Atasan saja',
            items: [{ name: 'Laptop', quantity: 2, recipient: 'Andi', note: '' }],
            signatures: signedSlots([
                { action: 'CREATED', metadata: { signature: 'data:image/png;base64,iVBORw0KGgo=' } },
                { action: 'UPDATED', metadata: { step: 'MANAGER', signerName: 'Pak M', how: 'paper' } },
            ], 'Leony'),
        });
        expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
        expect(buffer.length).toBeGreaterThan(1500);
    });
});


describe('snapshot PDF final', () => {
    it('menyimpan PDF dari transaksi final, lalu unduhan membaca bytes tersimpan', async () => {
        const { service, manager, dataSource } = setup({ version: 2 });
        const fixed = 'f4736c35-5485-4c3e-a541-72e9e9ffa4ec.pdf';
        jest.mocked(storeFinalPdf).mockResolvedValue(fixed);
        await expect(service.bump('flow-1', 'FIN', 'Final', null, manager as never)).resolves.toBe(3);
        expect(storeFinalPdf).toHaveBeenCalledWith(expect.any(Buffer));
        expect(manager.save).toHaveBeenCalledWith(RequestDocumentRevision, expect.objectContaining({ kind: 'FIN', finalPdfName: fixed }));
        dataSource.manager.findOne.mockResolvedValue({ finalPdfName: fixed });
        const snapshot = Buffer.from('%PDF snapshot');
        jest.mocked(readFinalPdf).mockResolvedValue(snapshot);
        const viewer = { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' };
        await expect(service.renderPdf(viewer, 't-1')).resolves.toMatchObject({ buffer: snapshot });
        expect(readFinalPdf).toHaveBeenCalledWith(fixed);
        expect(dataSource.manager.find).not.toHaveBeenCalled();
    });

    it('rute NONE tidak membutuhkan tanda tangan; Synology menggunakan rute, bukan tipe', () => {
        expect(approvalPdfSlots({ kind: 'HARDWARE' }, 'NONE')).toEqual([
            { role: 'MANAGER', label: 'Atasan langsung', required: false },
            { role: 'GM', label: 'Atasan tidak langsung', required: false },
        ]);
        expect(approvalPdfSlots({ kind: 'EFORM', formType: 'SYNOLOGY_NAS' }, 'MANAGER_GM').every((slot) => slot.required)).toBe(true);
        expect(approvalPdfSlots({ kind: 'EFORM', formType: 'VPN' }, 'MANAGER')[1]).toEqual({ role: 'GM', label: 'GM', required: false });
    });
});

describe('RequestDocumentService.scanFile', () => {
    const IT = { userId: 'it-1', role: 'AGENT', siteId: 'site-1' } as never;
    const dir = require('path').join(process.cwd(), 'uploads', 'request-scans');
    const name = `spec-${Date.now()}.pdf`;
    beforeAll(() => { require('fs').mkdirSync(dir, { recursive: true }); require('fs').writeFileSync(require('path').join(dir, name), '%PDF-1.4'); });
    afterAll(() => { require('fs').rmSync(require('path').join(dir, name), { force: true }); });

    it('serves the stored scan of an imported version to someone who may see the document', async () => {
        const { service, dataSource } = setup();
        (dataSource.manager.findOne as jest.Mock).mockResolvedValueOnce({ version: 2, kind: 'IMP', scanPath: `request-scans/${name}` });
        const file = await service.scanFile(IT, 't-1', 2);
        expect(file.path.endsWith(`request-scans/${name}`)).toBe(true);
        expect(file.mimeType).toBe('application/pdf');
    });

    it('says plainly when a version has no scan, and never leaves the scan folder', async () => {
        const { service, dataSource } = setup();
        (dataSource.manager.findOne as jest.Mock).mockResolvedValueOnce({ version: 2, kind: 'DIG', scanPath: null });
        await expect(service.scanFile(IT, 't-1', 2)).rejects.toThrow('Versi ini tidak punya hasil scan');
        (dataSource.manager.findOne as jest.Mock).mockResolvedValueOnce({ version: 2, kind: 'IMP', scanPath: 'tickets/other/secret.pdf' });
        await expect(service.scanFile(IT, 't-1', 2)).rejects.toThrow('Versi ini tidak punya hasil scan');
    });

    it('refuses someone outside the request', async () => {
        const { service } = setup();
        await expect(service.scanFile({ userId: 'x', role: 'USER', siteId: 'site-1' } as never, 't-1', 2)).rejects.toThrow('Tidak berhak');
    });

    it('lets kadivId (including cross-site) download PDF and scan, always returning MASKED final copy', async () => {
        const { service, ctx, dataSource } = setup();
        ctx.flow = { ...ctx.flow, kadivId: 'kadiv-1', signerRuleVersion: 'VPN_2027' } as never;
        Object.assign(ctx, { eform: { id: 'ef-1', formType: 'VPN', requesterName: 'Leony', documentNumber: 'F/ICT/04/1' } });
        const maskedBytes = Buffer.from('%PDF-masked');
        jest.mocked(readFinalPdf).mockResolvedValueOnce(maskedBytes);
        dataSource.manager.findOne.mockResolvedValueOnce({ version: 3, finalPdfName: 'masked.pdf', fullPdfName: 'full.pdf.enc' } as never);
        const decryptSpy = jest.fn();
        (service as never as { credentialCrypto: unknown }).credentialCrypto = { decryptBytes: decryptSpy };
        const res = await service.renderPdf({ userId: 'kadiv-1', role: UserRole.AGENT, siteId: 'site-2' }, 't-1');
        expect(res.buffer).toEqual(maskedBytes);
        expect(decryptSpy).not.toHaveBeenCalled();

        (dataSource.manager.findOne as jest.Mock).mockResolvedValueOnce({ version: 2, kind: 'IMP', scanPath: `request-scans/${name}` });
        await expect(service.scanFile({ userId: 'kadiv-1', role: UserRole.USER, siteId: 'site-9' }, 't-1', 2)).resolves.toBeDefined();
    });

    it('lets cross-site OPS creator download MASKED PDF only, and blocks non-creator OPS or demoted creator', async () => {
        const { service, ctx, dataSource } = setup();
        Object.assign(ctx, {
            kind: 'EFORM',
            hardware: null,
            eform: { id: 'ef-1', formType: 'VPN', requesterName: 'Leony', documentNumber: 'F/ICT/04/1' },
            ticket: { ...ctx.ticket, createdById: 'ops-creator' },
        });
        const maskedBytes = Buffer.from('%PDF-masked-creator');
        jest.mocked(readFinalPdf).mockResolvedValueOnce(maskedBytes);
        dataSource.manager.findOne.mockResolvedValueOnce({ version: 3, finalPdfName: 'masked.pdf', fullPdfName: 'full.pdf.enc' } as never);
        const decryptSpy = jest.fn();
        (service as never as { credentialCrypto: unknown }).credentialCrypto = { decryptBytes: decryptSpy };

        const res = await service.renderPdf({ userId: 'ops-creator', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-2' }, 't-1');
        expect(res.buffer).toEqual(maskedBytes);
        expect(decryptSpy).not.toHaveBeenCalled();

        await expect(service.renderPdf({ userId: 'ops-other', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-2' }, 't-1'))
            .rejects.toBeInstanceOf(ForbiddenException);
        for (const revokedRole of [UserRole.USER, UserRole.AGENT, UserRole.AGENT_ADMIN]) {
            await expect(service.renderPdf({ userId: 'ops-creator', role: revokedRole, siteId: 'site-2' }, 't-1'))
                .rejects.toBeInstanceOf(ForbiddenException);
        }
    });
});

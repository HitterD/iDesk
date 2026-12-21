import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestDocumentNumberService } from './request-document-number.service';

const IT: FlowActor = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RM Bagastyo' };
const TID = '0b6d3c4e-1111-4222-8333-444455556677';

function context(kind: 'EFORM' | 'HARDWARE', status?: string): FlowContext {
    const hardware = kind === 'HARDWARE';
    return {
        flow: { id: 'flow-1', ticketId: TID, kind } as never,
        ticket: { id: TID, siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
        kind, requesterId: 'req-1', requesterName: 'Leony', number: hardware ? 'HR-2026-0042' : 'F/ICT/04/0120',
        hardware: hardware ? ({ id: 'hr-1', requestNumber: 'HR-2026-0042', status: status ?? RequestStatus.PROCUREMENT } as never) : null,
        eform: hardware ? null : ({ id: 'ef-1', formType: EFormType.VPN, status: status ?? EFormStatus.PENDING_ICT, documentNumber: 'F/ICT/04/0120' } as never),
        signed: { manager: false, gm: false }, phase: 'other', step: null, approverId: null,
    };
}

type Renumber = { version: number; updated: number; skipped: number } | null;

function setup(ctx: FlowContext, taken = false, signedUploaded = false, highest = 120, renumber: Renumber | Error = null) {
    const manager = {
        exists: jest.fn(async (entity: unknown) => (entity === EFormSignedUpload ? signedUploaded : taken)),
        query: jest.fn(async () => [{ maxSeq: String(highest) }]),
        update: jest.fn(async () => undefined),
        save: jest.fn(async (_e: unknown, v: unknown) => v),
        create: jest.fn((_e: unknown, v: unknown) => v),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager };
    const reader = { load: jest.fn(async () => ctx) };
    const audit = { logAsync: jest.fn() };
    const documents = { bump: jest.fn(async () => 4) };
    const signedUploads = {
        renumberLatest: jest.fn(async () => {
            if (renumber instanceof Error) throw renumber;
            return renumber;
        }),
    };
    const service = new RequestDocumentNumberService(dataSource as never, reader as never, audit as never, documents as never, signedUploads as never);
    return { service, manager, audit, documents, signedUploads };
}

describe('RequestDocumentNumberService.update', () => {
    it('a new number advances the document version, in the same transaction; the same number does not', async () => {
        const { service, manager, documents } = setup(context('EFORM'));
        await service.update(IT, TID, 'F/ICT/04/0125');
        expect(documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', 'Nomor dokumen diubah — F/ICT/04/0125', 'it-1', manager);

        documents.bump.mockClear();
        await service.update(IT, TID, 'F/ICT/04/0120');
        expect(documents.bump).not.toHaveBeenCalled();
    });

    it('changes an e-form number and audits it', async () => {
        const { service, manager, audit } = setup(context('EFORM'));
        await expect(service.update(IT, TID, 'F/ICT/04/0125')).resolves.toEqual({ documentNumber: 'F/ICT/04/0125', signedFormStale: false, signedForm: null });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, { documentNumber: 'F/ICT/04/0125' });
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'it-1', action: AuditAction.EFORM_DOCUMENT_NUMBER_UPDATE, entityId: 'ef-1',
            oldValue: { documentNumber: 'F/ICT/04/0120' }, newValue: { documentNumber: 'F/ICT/04/0125' },
        }));
    });

    it('changes a hardware number (requestNumber) and records an activity row', async () => {
        const { service, manager } = setup(context('HARDWARE'));
        await expect(service.update(IT, TID, ' HR/2026/0042-A ')).resolves.toEqual({ documentNumber: 'HR/2026/0042-A', signedFormStale: false, signedForm: null });
        expect(manager.update).toHaveBeenCalledWith(HardwareRequest, { id: 'hr-1' }, { requestNumber: 'HR/2026/0042-A' });
        expect(manager.save).toHaveBeenCalledWith(HardwareRequestActivity, expect.objectContaining({
            requestId: 'hr-1', actorId: 'it-1', metadata: { change: 'DOCUMENT_NUMBER', from: 'HR-2026-0042', to: 'HR/2026/0042-A' },
        }));
    });

    it('document number must be unique', async () => {
        const e = setup(context('EFORM'), true);
        await expect(e.service.update(IT, TID, 'F/ICT/04/0001')).rejects.toBeInstanceOf(ConflictException);
        expect(e.manager.update).not.toHaveBeenCalled();
        const h = setup(context('HARDWARE'), true);
        await expect(h.service.update(IT, TID, 'HR-2026-0001')).rejects.toBeInstanceOf(ConflictException);
    });

    it('a unique-index race answers like the check', async () => {
        const { service, manager } = setup(context('HARDWARE'));
        manager.update.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }));
        await expect(service.update(IT, TID, 'HR-2026-0001')).rejects.toBeInstanceOf(ConflictException);
    });

    it.each(['', '   ', 'a b', 'x'.repeat(51), '../x', '-start'])('refuses the invalid number %p', async (value) => {
        await expect(setup(context('EFORM')).service.update(IT, TID, value)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a hardware number respects the 32 character column', async () => {
        await expect(setup(context('HARDWARE')).service.update(IT, TID, 'H'.repeat(33))).rejects.toBeInstanceOf(BadRequestException);
        await expect(setup(context('HARDWARE')).service.update(IT, TID, 'H'.repeat(32))).resolves.toBeDefined();
    });

    it('is refused for a finished, rejected or cancelled request', async () => {
        await expect(setup(context('EFORM', EFormStatus.CONFIRMED)).service.update(IT, TID, 'F/ICT/04/0125')).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(context('EFORM', EFormStatus.REJECTED)).service.update(IT, TID, 'F/ICT/04/0125')).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(context('HARDWARE', RequestStatus.COMPLETED)).service.update(IT, TID, 'HR-9')).rejects.toBeInstanceOf(ConflictException);
        await expect(setup(context('HARDWARE', RequestStatus.CANCELLED)).service.update(IT, TID, 'HR-9')).rejects.toBeInstanceOf(ConflictException);
    });

    it('only a processor of the ticket site may edit', async () => {
        await expect(setup(context('EFORM')).service.update({ ...IT, role: UserRole.USER }, TID, 'F/1')).rejects.toBeInstanceOf(ForbiddenException);
        await expect(setup(context('EFORM')).service.update({ ...IT, siteId: 'site-2' }, TID, 'F/1')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('menolak nomor yang bukan format jenis form ini, atau melompat jauh dari urutan terakhir', async () => {
        const { service, manager } = setup(context('EFORM'));
        await expect(service.update(IT, TID, 'F/ICT/04-W/0121')).rejects.toThrow('F/ICT/04/NNNN');
        await expect(service.update(IT, TID, 'ABC-1')).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.update(IT, TID, 'F/ICT/04/0141')).rejects.toThrow('terlalu jauh');
        await expect(service.update(IT, TID, 'F/ICT/04/0140')).resolves.toMatchObject({ documentNumber: 'F/ICT/04/0140' });
        expect(manager.update).toHaveBeenCalledTimes(1);
    });

    it('mengambil kunci penomoran jenis form sebelum membaca nomor tertinggi', async () => {
        const { service, manager } = setup(context('EFORM'));
        await service.update(IT, TID, 'F/ICT/04/0125');
        const calls = (manager.query as jest.Mock).mock.calls;
        expect(calls[0][0]).toContain('pg_advisory_xact_lock');
        expect(calls[0][1][0]).toBe('eform-document-number:F/ICT/04/');
        expect(calls[1][0]).toContain('MAX(');
    });

    it('menulis nomor baru ke form ber-TTD terbaru, dari nomor lama ke nomor baru, setelah transaksi', async () => {
        const done = { version: 2, updated: 1, skipped: 0 };
        const { service, signedUploads } = setup(context('EFORM'), false, true, 120, done);
        await expect(service.update(IT, TID, 'F/ICT/04/0125')).resolves.toEqual({ documentNumber: 'F/ICT/04/0125', signedFormStale: false, signedForm: done });
        expect(signedUploads.renumberLatest).toHaveBeenCalledWith('ef-1', 'F/ICT/04/0120', 'F/ICT/04/0125', 'it-1');
    });

    it('masih meminta TTD ulang bila tidak ada file versi terbaru yang bisa diganti (foto, scan)', async () => {
        const { service } = setup(context('EFORM'), false, true, 120, { version: 2, updated: 0, skipped: 2 });
        await expect(service.update(IT, TID, 'F/ICT/04/0125')).resolves.toMatchObject({ signedFormStale: true });
    });

    it('nomor tetap tersimpan bila penulisan ulang PDF gagal, dan meminta TTD ulang', async () => {
        const { service, manager } = setup(context('EFORM'), false, true, 120, new Error('disk'));
        await expect(service.update(IT, TID, 'F/ICT/04/0125')).resolves.toEqual({ documentNumber: 'F/ICT/04/0125', signedFormStale: true, signedForm: null });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, { documentNumber: 'F/ICT/04/0125' });
    });

    it('tanpa form ber-TTD tidak ada yang perlu ditandatangani ulang', async () => {
        const { service } = setup(context('EFORM'));
        await expect(service.update(IT, TID, 'F/ICT/04/0125')).resolves.toMatchObject({ signedFormStale: false, signedForm: null });
    });

    it('nomor tiket hardware tidak menyentuh form ber-TTD', async () => {
        const { service, signedUploads } = setup(context('HARDWARE'));
        await service.update(IT, TID, 'HR-2026-0043');
        expect(signedUploads.renumberLatest).not.toHaveBeenCalled();
    });

    it('an unchanged number is accepted without a write', async () => {
        const { service, manager, signedUploads } = setup(context('EFORM'));
        await expect(service.update(IT, TID, 'F/ICT/04/0120')).resolves.toEqual({ documentNumber: 'F/ICT/04/0120', signedFormStale: false, signedForm: null });
        expect(signedUploads.renumberLatest).not.toHaveBeenCalled();
        expect(manager.update).not.toHaveBeenCalled();
    });
});

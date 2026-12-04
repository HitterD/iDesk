import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestDetailsEditService } from './request-details-edit.service';
import type { FlowActor } from './request-flow-review.service';

const ID = '0b6d3c4e-1111-4222-8333-444455556677';
const actor: FlowActor = { userId: 'requester', fullName: 'Pemohon', role: UserRole.USER, siteId: 'site-other' };
const dto = { startDate: '2026-12-04', formData: { alasan: 'Akses baru', password: 'do-not-store' }, reason: 'Lokasi berganti' };

function setup(signed: boolean, status = EFormStatus.PENDING_ICT) {
    const flow = { id: 'flow', route: 'MANAGER_GM', managerId: 'manager', gmId: 'gm', documentVersion: 4 };
    const ctx = {
        flow, ticket: { id: ID, siteId: 'site', ticketNumber: 'TKT-1' }, kind: 'EFORM', requesterId: actor.userId,
        eform: { id: 'request', status, formType: EFormType.WEBSITE, formData: { alasan: 'Akses lama' } },
        signed: { manager: signed, gm: signed },
    };
    const manager = { update: jest.fn(async (..._args: unknown[]) => undefined) };
    const ds = { transaction: (cb: (m: unknown) => unknown) => cb(manager) };
    const reader = { load: jest.fn(async () => ctx) };
    const stepper = { advance: jest.fn(async () => 'MANAGER'), tellWithin: jest.fn(async () => jest.fn()) };
    const documents = { bump: jest.fn(async () => 5) };
    const notifier = { tellUser: jest.fn(), askApprover: jest.fn() };
    const service = new RequestDetailsEditService(ds as never, reader as never, stepper as never, documents as never,
        notifier as never, {} as never, { logAsync: jest.fn() } as never);
    return { service, manager, documents, stepper, notifier, ctx };
}

describe('Edit E-Form setelah diajukan', () => {
    it('pemohon mengganti jawaban, membuat revisi dan mengulang persetujuan dari awal', async () => {
        const { service, manager, stepper, documents, notifier, ctx } = setup(true);
        await expect(service.editEform(actor, ID, dto)).resolves.toEqual({ version: 5, approvalsReset: true });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'request' }, { formData: { alasan: 'Akses baru', dariTanggal: '2026-12-04', sampaiTanggal: '' } });
        expect(manager.update).toHaveBeenCalledWith(EFormApproval, expect.objectContaining({ action: 'APPROVED' }), expect.objectContaining({ action: 'VOID' }));
        expect(manager.update).toHaveBeenCalledWith(EFormSignature, { eformRequestId: 'request', signerRole: 'MANAGER' }, { signerRole: 'VOID_MANAGER' });
        expect(documents.bump).toHaveBeenCalledWith('flow', 'GEN', expect.stringContaining('persetujuan diulang'), actor.userId, manager);
        expect(stepper.tellWithin).toHaveBeenCalledWith(manager, ctx, expect.objectContaining({ text: expect.stringContaining('Akses lama → Akses baru') }));
        expect(notifier.askApprover).toHaveBeenCalledWith(ctx, 'MANAGER', 'manager');
        expect(notifier.tellUser).toHaveBeenCalledWith(ctx, 'gm', expect.any(String), expect.any(String));
    });

    it('tanpa tanda tangan hanya membuat revisi', async () => {
        const { service, stepper } = setup(false, EFormStatus.PENDING_REVIEW);
        await expect(service.editEform(actor, ID, dto)).resolves.toEqual({ version: 5, approvalsReset: false });
        expect(stepper.advance).not.toHaveBeenCalled();
    });

    it('menolak pengeditan oleh bukan pemohon/ICT dan permintaan yang sudah selesai', async () => {
        await expect(setup(false).service.editEform({ ...actor, userId: 'other' }, ID, dto)).rejects.toThrow('Hanya pemohon');
        await expect(setup(true, EFormStatus.CONFIRMED).service.editEform(actor, ID, dto)).rejects.toThrow('tidak bisa diubah lagi');
    });
});

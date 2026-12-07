import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestFlow } from '../entities/request-flow.entity';
import { RequestDetailsEditService } from './request-details-edit.service';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';

const ID = '0b6d3c4e-1111-4222-8333-444455556677';
const actor: FlowActor = { userId: 'requester', fullName: 'Pemohon', role: UserRole.USER, siteId: 'site-other' };
const dto = { startDate: '2026-12-04', formData: { alasan: 'Akses baru', password: 'do-not-store' }, reason: 'Lokasi berganti' };

function setup(signed: boolean, status = EFormStatus.PENDING_ICT, storedDivision?: string) {
    const flow = { id: 'flow', route: 'MANAGER_GM', managerId: 'manager', gmId: 'gm', documentVersion: 4 };
    const ctx = {
        flow, ticket: { id: ID, siteId: 'site', ticketNumber: 'TKT-1' }, kind: 'EFORM', requesterId: actor.userId,
        eform: { id: 'request', status, formType: EFormType.WEBSITE, formData: { alasan: 'Akses lama', ...(storedDivision ? { divisi: storedDivision } : {}) } },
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

    it('mengubah departemen, divisi dan jabatan: tersimpan dan tercatat dengan label masing-masing', async () => {
        const { service, manager, stepper } = setup(false, EFormStatus.PENDING_REVIEW);
        await service.editEform(actor, ID, { ...dto, requesterDepartment: 'Security & Network Infrastructure', requesterDivision: 'Divisi ICT', requesterJobTitle: 'Engineer' } as never);
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'request' }, expect.objectContaining({
            formData: expect.objectContaining({ divisi: 'Divisi ICT' }),
            requesterDepartment: 'Security & Network Infrastructure',
            requesterJobTitle: 'Engineer',
        }));
        const text = (stepper.tellWithin as jest.Mock).mock.calls[0][2].text as string;
        expect(text).toContain('Departemen: ');
        expect(text).toContain('Divisi: ');
        expect(text).toContain('Jabatan: ');
        expect(text).toContain('→ Divisi ICT');
    });

    it('mengosongkan Divisi menghapus nilai lama dan mencatatnya di riwayat', async () => {
        const { service, manager, stepper } = setup(false, EFormStatus.PENDING_REVIEW, 'Divisi ICT');
        await service.editEform(actor, ID, { ...dto, requesterDivision: '   ' } as never);
        const written = manager.update.mock.calls.find(([entity]) => entity === EFormRequest)?.[2] as { formData: Record<string, unknown> };
        expect(written.formData).not.toHaveProperty('divisi');
        const text = (stepper.tellWithin as jest.Mock).mock.calls[0][2].text as string;
        expect(text).toContain('Divisi: Divisi ICT → -');
    });

    it('tanpa kolom divisi di permintaan, divisi lama tetap', async () => {
        const { service, manager } = setup(false, EFormStatus.PENDING_REVIEW, 'Divisi ICT');
        await service.editEform(actor, ID, dto as never);
        const written = manager.update.mock.calls.find(([entity]) => entity === EFormRequest)?.[2] as { formData: Record<string, unknown> };
        expect(written.formData.divisi).toBe('Divisi ICT');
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

    it('saat isian berubah padahal atasan ber-TTD sudah nonaktif: bukti lama ditandai VOID dan alur kembali ke tinjauan IT tanpa meminta atasan nonaktif', async () => {
        const flow = { id: 'flow', route: 'MANAGER_GM', managerId: 'mgr-dead', gmId: 'gm-1', returnedReason: null, documentVersion: 4 };
        const ctx = {
            flow, ticket: { id: ID, siteId: 'site', ticketNumber: 'TKT-1' }, kind: 'EFORM', requesterId: actor.userId,
            eform: { id: 'request', status: EFormStatus.PENDING_GM, formType: EFormType.VPN, formData: { alasan: 'Akses lama' } },
            signed: { manager: true, gm: false },
        };
        const manager = {
            update: jest.fn(async () => undefined),
            delete: jest.fn(async () => undefined),
            save: jest.fn(async (_e: unknown, v: unknown) => v),
            create: jest.fn((_e: unknown, v: unknown) => v),
            findOne: jest.fn(async () => ({ id: 'mgr-dead', isActive: false })),
        };
        const ds = { transaction: (cb: (m: unknown) => unknown) => cb(manager) };
        const reader = { load: jest.fn(async () => ctx) };
        const documents = { bump: jest.fn(async () => 5) };
        const linked = { recordWithin: jest.fn(async () => async () => undefined) };
        const stepper = new RequestFlowStepper({} as never, documents as never, linked as never);
        const notifier = { tellUser: jest.fn(), askApprover: jest.fn() };
        const svc = new RequestDetailsEditService(ds as never, reader as never, stepper, documents as never, notifier as never, {} as never, { logAsync: jest.fn() } as never);

        await expect(svc.editEform(actor, ID, { ...dto, endDate: '2026-12-31' })).resolves.toEqual({ version: 5, approvalsReset: true });

        expect(manager.update).toHaveBeenCalledWith(EFormApproval, expect.objectContaining({ action: 'APPROVED' }), expect.objectContaining({ action: 'VOID' }));
        expect(manager.update).toHaveBeenCalledWith(EFormSignature, { eformRequestId: 'request', signerRole: 'MANAGER' }, { signerRole: 'VOID_MANAGER' });
        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow' }, { returnedReason: 'Pilih atasan penyetuju', managerId: null });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'request' }, expect.objectContaining({ status: EFormStatus.PENDING_REVIEW, currentApproverId: null }));
        expect(notifier.askApprover).not.toHaveBeenCalled();
    });
});

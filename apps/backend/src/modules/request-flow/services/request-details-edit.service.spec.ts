import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { openAccessIssue } from '../domain/access-issue';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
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
    const manager = { update: jest.fn(async (..._args: unknown[]) => undefined), findOne: jest.fn(async (): Promise<unknown> => null) };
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
        await expect(service.editEform(actor, ID, dto)).resolves.toEqual({ version: 5, approvalsReset: true, signedFormVoided: false });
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

    it('catatan ICT dari akses sebelumnya tidak hilang saat isian diubah, dan tidak bisa dikirim lewat isian', async () => {
        const { service, manager, ctx } = setup(false, EFormStatus.PENDING_ICT);
        Object.assign(ctx.eform.formData, { fulfillmentNotes: 'Catatan ICT' });
        await service.editEform(actor, ID, { ...dto, formData: { ...dto.formData, fulfillmentNotes: 'palsu' } } as never);
        const written = manager.update.mock.calls.find(([entity]) => entity === EFormRequest)?.[2] as { formData: Record<string, unknown> };
        expect(written.formData.fulfillmentNotes).toBe('Catatan ICT');
    });

    it('tanpa tanda tangan hanya membuat revisi', async () => {
        const { service, stepper } = setup(false, EFormStatus.PENDING_REVIEW);
        await expect(service.editEform(actor, ID, dto)).resolves.toEqual({ version: 5, approvalsReset: false, signedFormVoided: false });
        expect(stepper.advance).not.toHaveBeenCalled();
    });

    describe('form ber-TTD yang sudah diupload (Q13)', () => {
        const issue = { note: 'Password salah', byName: 'Pemohon', at: '2026-12-23T08:38:00.000Z' };
        function paper(over: Record<string, unknown> = {}, latest: object | null = { id: 'up-2', version: 2, status: 'PENDING_REVIEW' }) {
            const env = setup(false, EFormStatus.PENDING_ICT);
            Object.assign(env.ctx.eform, {
                approvalMode: 'PAPER_UPLOAD', formType: EFormType.VPN, requesterJobTitle: 'Staff',
                formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', fulfilledWithoutCredentials: false }, ...over,
            });
            const manager = Object.assign(env.manager, { findOne: jest.fn(async () => latest) });
            const notifier = Object.assign(env.notifier, { tellRequester: jest.fn(async () => undefined) });
            const written = () => manager.update.mock.calls.find(([entity]) => entity === EFormRequest)![2] as { status?: string; formData: Record<string, unknown> };
            return { ...env, manager, notifier, written };
        }
        const same = { startDate: '2027-01-01', endDate: '2027-12-31', formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor' }, reason: 'Ada yang berubah' };

        it.each([
            ['Periode akses diubah', { ...same, endDate: '2027-07-01' }],
            ['Alasan diubah', { ...same, formData: { ...same.formData, alasan: 'Dinas luar kota' } }],
            ['Jenis akses diubah', { ...same, formData: { ...same.formData, kebutuhanAkses: 'Akses Jaringan Kantor' } }],
            ['Jenis akses, periode akses dan alasan diubah', { ...same, endDate: '2027-07-01', formData: { alasan: 'Lain', kebutuhanAkses: 'Akses Jaringan Kantor' } }],
        ])('%s: form lama tidak berlaku dan pemohon upload lagi', async (why, change) => {
            const { service, manager, stepper, written } = paper();
            await expect(service.editEform(actor, ID, change as never)).resolves.toMatchObject({ signedFormVoided: true, approvalsReset: false });
            expect(manager.update).toHaveBeenCalledWith(EFormSignedUpload, { id: 'up-2' }, expect.objectContaining({ status: 'STALE', revisionReason: why }));
            expect(written()).toMatchObject({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, signedUploadReminderSentAt: null });
            expect((stepper.tellWithin as jest.Mock).mock.calls[0][2].text).toContain('Form ber-TTD v2 tidak berlaku lagi');
        });

        it('alasan yang hanya berbeda setelah 200 karakter tetap terhitung berubah', async () => {
            const long = 'x'.repeat(250);
            const { service } = paper({ formData: { alasan: long, kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31' } });
            await expect(service.editEform(actor, ID, { ...same, formData: { ...same.formData, alasan: `${long}y` } } as never)).resolves.toMatchObject({ signedFormVoided: true });
        });

        it('hanya jabatan yang berubah: form ber-TTD dan laporan pemohon tetap', async () => {
            const { service, manager, written, stepper } = paper({ formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', fulfilledWithoutCredentials: false, accessIssue: issue } });
            await expect(service.editEform(actor, ID, { ...same, requesterJobTitle: 'Supervisor' } as never)).resolves.toMatchObject({ signedFormVoided: false });
            expect(manager.update).not.toHaveBeenCalledWith(EFormSignedUpload, expect.anything(), expect.anything());
            expect(written()).not.toHaveProperty('status');
            expect(written().formData.accessIssue).toEqual(issue);
            expect((stepper.tellWithin as jest.Mock).mock.calls[0][2].text).not.toMatch(/accessIssue|fulfilledWithoutCredentials/);
        });

        it('tanggal akhir yang ditandatangani tetap selama form masih berlaku, dan hilang bila form batal', async () => {
            const formData = { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', fulfilledWithoutCredentials: false, signedEndDate: '2028-01-01' };
            const kept = paper({ formData });
            await kept.service.editEform(actor, ID, { ...same, requesterJobTitle: 'Supervisor' } as never);
            expect(kept.written().formData).toMatchObject({ sampaiTanggal: '2027-12-31', signedEndDate: '2028-01-01', fulfilledWithoutCredentials: false });
            const voided = paper({ formData });
            await voided.service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(voided.written().formData).not.toHaveProperty('signedEndDate');
            expect(voided.written().formData).not.toHaveProperty('fulfilledWithoutCredentials');
        });

        it('laporan "akses belum berfungsi" tidak hilang walau form ber-TTD batal', async () => {
            const { service, written } = paper({ formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', accessIssue: issue } });
            await service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(written()).toMatchObject({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, formData: { accessIssue: issue } });
            expect(openAccessIssue({ status: written().status as EFormStatus, formData: written().formData } as never)).toEqual(issue);
        });

        it('akses yang sudah diberikan tetap berakhir pada tanggalnya sendiri, juga setelah diedit dua kali', async () => {
            const first = paper();
            await first.service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(first.written().formData).toMatchObject({ sampaiTanggal: '2027-07-01', givenEndDate: '2027-12-31' });
            const second = paper({ status: EFormStatus.AWAITING_SIGNED_UPLOAD, formData: first.written().formData }, null);
            await second.service.editEform(actor, ID, { ...same, endDate: '2027-08-01' } as never);
            expect(second.written().formData).toMatchObject({ sampaiTanggal: '2027-08-01', givenEndDate: '2027-12-31' });
            const never = paper({ formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31' } });
            await never.service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(never.written().formData).not.toHaveProperty('givenEndDate');
        });

        it('tiket lama jalur aplikasi: form yang disimpan ICT ikut batal, statusnya tetap di persetujuan', async () => {
            const { service, manager, written } = paper({ approvalMode: 'IN_APP', status: EFormStatus.PENDING_GM });
            await expect(service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never)).resolves.toMatchObject({ signedFormVoided: false });
            expect(manager.update).toHaveBeenCalledWith(EFormSignedUpload, { id: 'up-2' }, expect.objectContaining({ status: 'STALE' }));
            expect(written()).not.toHaveProperty('status');
        });

        it('belum ada form yang diupload: tidak ada yang dibatalkan', async () => {
            const { service, manager } = paper({ status: EFormStatus.AWAITING_SIGNED_UPLOAD }, null);
            await expect(service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never)).resolves.toMatchObject({ signedFormVoided: false });
            expect(manager.update).not.toHaveBeenCalledWith(EFormSignedUpload, expect.anything(), expect.anything());
        });

        it('tanpa penandatangan: form lama gugur tetapi permintaan tetap di ICT dan pemohon tidak diminta upload', async () => {
            const w = paper();
            Object.assign(w.ctx.flow, { signerPolicy: 'OPTIONAL', managerId: null, gmId: null, route: 'NONE' });
            await w.service.editEform({ userId: 'it-1', fullName: 'Nadia', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site' }, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(w.manager.update).toHaveBeenCalledWith(EFormSignedUpload, expect.anything(), expect.objectContaining({ status: 'STALE' }));
            expect(w.manager.update).not.toHaveBeenCalledWith(EFormRequest, expect.anything(), expect.objectContaining({ status: EFormStatus.AWAITING_SIGNED_UPLOAD }));
            expect(w.notifier.tellRequester).not.toHaveBeenCalled();
            expect((w.stepper.tellWithin as jest.Mock).mock.calls[0][2].text).not.toContain('mengupload form yang baru');
        });

        it('pemohon diberi tahu hanya bila yang mengubah ICT', async () => {
            const byIct = paper();
            await byIct.service.editEform({ userId: 'it-1', fullName: 'Nadia', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site' }, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(byIct.notifier.tellRequester).toHaveBeenCalledWith(byIct.ctx, 'Upload ulang form ber-TTD', expect.stringContaining('Nadia'));
            const own = paper();
            await own.service.editEform(actor, ID, { ...same, endDate: '2027-07-01' } as never);
            expect(own.notifier.tellRequester).not.toHaveBeenCalled();
        });
    });

    it.each([
        [undefined, 'Isi tanggal selesai'],
        ['2028-01-01', 'Maksimal 12 bulan'],
    ])('VPN tidak bisa dibuat permanen lewat edit (tanggal akhir %s)', async (endDate, message) => {
        const { service, manager, documents, ctx } = setup(false);
        ctx.eform.formType = EFormType.VPN;
        await expect(service.editEform(actor, ID, { ...dto, endDate } as never)).rejects.toThrow(message);
        expect(manager.update).not.toHaveBeenCalled();
        expect(documents.bump).not.toHaveBeenCalled();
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

        await expect(svc.editEform(actor, ID, { ...dto, endDate: '2026-12-31' })).resolves.toEqual({ version: 5, approvalsReset: true, signedFormVoided: false });

        expect(manager.update).toHaveBeenCalledWith(EFormApproval, expect.objectContaining({ action: 'APPROVED' }), expect.objectContaining({ action: 'VOID' }));
        expect(manager.update).toHaveBeenCalledWith(EFormSignature, { eformRequestId: 'request', signerRole: 'MANAGER' }, { signerRole: 'VOID_MANAGER' });
        expect(manager.update).toHaveBeenCalledWith(RequestFlow, { id: 'flow' }, { returnedReason: 'Pilih atasan penyetuju', managerId: null });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'request' }, expect.objectContaining({ status: EFormStatus.PENDING_REVIEW, currentApproverId: null }));
        expect(notifier.askApprover).not.toHaveBeenCalled();
    });
});

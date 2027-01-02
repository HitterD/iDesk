import { BadRequestException } from '@nestjs/common';
import { UserRole } from '../users/enums/user-role.enum';
import { EFormRequestService } from './eform-request.service';
import { EFormStatus, EFormType } from './entities/eform-request.entity';

const SITE = 'site-spj';
const ICT = { role: UserRole.ADMIN, siteId: SITE };
const PERMANENT_REFUSED = 'VPN tidak boleh permanen. Buat pengajuan baru dengan tanggal selesai (maksimal 12 bulan).';
const LEGACY_VPN_REFUSED = 'Pengajuan VPN baru melalui jalur lama tidak lagi diterima karena wajib mengikuti ketentuan TTD 2027. Gunakan alur pengajuan E-Form terbaru (POST /request-flow/eform).';

/** The legacy `/eform-request` routes: no screen uses them to write, but the API still answers. VPN only. */
describe('EFormRequestService: VPN is never permanent on the legacy routes', () => {
    const setup = (stored: { formType?: EFormType; formData?: Record<string, unknown> } = {}) => {
        const request = {
            id: 'ef-1', formType: stored.formType ?? EFormType.VPN, status: EFormStatus.PENDING_ICT, siteId: SITE,
            formData: stored.formData ?? {}, submittedAt: new Date('2027-01-01T03:00:00Z'),
        };
        const save = jest.fn(async (v: object) => ({ id: 'ef-1', ...v }));
        const eforms = {
            findOne: jest.fn(async () => request),
            create: jest.fn((v: object) => v),
            save,
            manager: { transaction: jest.fn(async (work: (m: unknown) => unknown) => work({ query: async () => [{ maxSeq: null }], save: (_e: unknown, v: object) => save(v) })) },
        };
        const approvals = { save: jest.fn() };
        const signatures = { save: jest.fn() };
        const credentials = { save: jest.fn() };
        const service = new EFormRequestService(
            { logAsync: jest.fn() } as never, eforms as never, approvals as never, signatures as never, credentials as never,
            { encrypt: jest.fn(() => ({ ciphertext: 'c', iv: 'i', authTag: 't' })) } as never, {} as never, {} as never,
            { emit: jest.fn() } as never, { findOne: jest.fn(async () => ({ id: 'u-1', siteId: SITE })) } as never,
            { handlingSiteId: jest.fn(async () => SITE) } as never,
        );
        const writes = [save, approvals.save, signatures.save, credentials.save];
        return { service, writes };
    };

    const create = (service: EFormRequestService, formType: EFormType, formData: Record<string, unknown>) =>
        service.createRequest('u-1', 'Budi Contoh', { formType, formData, termsAccepted: true, signatureData: 'sig', managerId: 'u-2' } as never);

    const refuses = async (act: Promise<unknown>, message: string, writes: jest.Mock[]) => {
        await expect(act).rejects.toThrow(new BadRequestException(message));
        for (const write of writes) expect(write).not.toHaveBeenCalled();
    };

    it.each([
        ['no end date', {}],
        ['an empty end date', { dariTanggal: '2027-01-01', sampaiTanggal: '' }],
        ['the word Permanen', { dariTanggal: '2027-01-01', sampaiTanggal: 'Permanen' }],
        ['more than 12 months', { dariTanggal: '2027-01-01', sampaiTanggal: '2028-02-01' }],
        ['a valid 12-month period', { dariTanggal: '2027-01-01', sampaiTanggal: '2028-01-01' }],
    ])('create refuses VPN on legacy route (%s) and directs callers to POST /request-flow/eform', async (_name, formData) => {
        const { service, writes } = setup();
        await refuses(create(service, EFormType.VPN, formData), LEGACY_VPN_REFUSED, writes);
    });

    it('create leaves the other types as they were', async () => {
        for (const formType of Object.values(EFormType).filter((type) => type !== EFormType.VPN)) {
            const { service } = setup();
            await expect(create(service, formType, {})).resolves.toBeDefined();
        }
    });

    it.each([
        ['credentials', (s: EFormRequestService) => s.submitCredentials(ICT, 'ef-1', 'u-ict', UserRole.ADMIN, { username: 'u', password: 'p' } as never)],
        ['fulfill', (s: EFormRequestService) => s.fulfillRequest(ICT, 'ef-1', 'u-ict', UserRole.ADMIN, { notes: 'Akses aktif' })],
    ])('%s refuses an old VPN request without a valid period, and writes nothing', async (_name, act) => {
        for (const formData of [{}, { sampaiTanggal: '' }, { dariTanggal: '2027-01-01', sampaiTanggal: '2029-01-01' }]) {
            const { service, writes } = setup({ formData });
            await refuses(act(service), PERMANENT_REFUSED, writes);
        }
    });

    it.each([
        ['credentials', (s: EFormRequestService) => s.submitCredentials(ICT, 'ef-1', 'u-ict', UserRole.ADMIN, { username: 'u', password: 'p' } as never)],
        ['fulfill', (s: EFormRequestService) => s.fulfillRequest(ICT, 'ef-1', 'u-ict', UserRole.ADMIN, { notes: 'Akses aktif' })],
    ])('%s still works for a VPN request with a valid period and for other permanent access', async (_name, act) => {
        for (const stored of [
            { formData: { dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31' } },
            { formType: EFormType.EMAIL },
            { formType: EFormType.SYNOLOGY_NAS },
        ]) {
            await expect(act(setup(stored).service)).resolves.toMatchObject({ status: EFormStatus.CONFIRMED });
        }
    });
});

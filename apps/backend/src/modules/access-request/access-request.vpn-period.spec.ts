import { BadRequestException } from '@nestjs/common';
import { UserRole } from '../users/enums/user-role.enum';
import { AccessRequestService } from './access-request.service';
import { AccessRequestStatus } from './entities/access-request.entity';

const ACTOR = { role: UserRole.ADMIN, siteId: 'site-spj' };
const PERMANENT_REFUSED = 'VPN tidak boleh permanen. Buat pengajuan baru dengan tanggal selesai (maksimal 12 bulan).';

/** The legacy `/access-request` module is still served: its VPN type must end within 12 months too. */
describe('AccessRequestService: VPN is never permanent', () => {
    const setup = (typeName = 'VPN', stored: Record<string, unknown> = {}) => {
        const row = {
            id: 'ar-1', ticketId: 't-1', status: AccessRequestStatus.VERIFIED, createdAt: new Date('2027-01-01T03:00:00Z'),
            ticket: { siteId: 'site-spj' }, accessType: { id: 'at-1', name: typeName }, ...stored,
        };
        const ticketRepo = { create: jest.fn((v: object) => v), save: jest.fn(async (v: object) => ({ id: 't-1', ...v })) };
        const repo = {
            create: jest.fn((v: object) => v),
            save: jest.fn(async (v: object) => ({ id: 'ar-1', ...v })),
            findOne: jest.fn(async () => ({ ...row })),
        };
        const manager = { findOne: jest.fn(async () => ({ ...row })), update: jest.fn(), save: jest.fn(async (_e: unknown, v: object) => v) };
        const service = new AccessRequestService(
            { logAsync: jest.fn() } as never, repo as never,
            { findOne: jest.fn(async () => row.accessType) } as never, ticketRepo as never,
            { findOne: jest.fn(async () => ({ id: 'u-1', siteId: 'site-spj' })) } as never,
            { emit: jest.fn() } as never, { encrypt: jest.fn(() => 'enc'), decrypt: jest.fn((v: string) => v) } as never,
            { transaction: jest.fn(async (work: (m: unknown) => unknown) => work(manager)) } as never,
            { handlingSiteId: jest.fn(async () => 'site-spj') } as never,
        );
        return { service, writes: [ticketRepo.save, repo.save, manager.update, manager.save] };
    };

    const create = (service: AccessRequestService, period: object) =>
        service.create('u-1', { accessTypeId: 'at-1', purpose: 'WFH', ...period });
    const grant = (service: AccessRequestService) =>
        service.createAccess('ar-1', 'u-ict', { accessCredentials: 'x' }, ACTOR);

    const refuses = async (act: Promise<unknown>, message: string, writes: jest.Mock[]) => {
        await expect(act).rejects.toThrow(new BadRequestException(message));
        for (const write of writes) expect(write).not.toHaveBeenCalled();
    };

    it.each([
        ['no end date', {}, 'Isi tanggal selesai'],
        ['more than 12 months', { validFrom: '2027-01-01', validUntil: '2028-02-01' }, 'Maksimal 12 bulan'],
        ['an end before the start', { validFrom: '2027-06-01', validUntil: '2027-05-01' }, 'Tanggal selesai sebelum mulai'],
    ])('create refuses %s, before the ticket exists', async (_name, period, message) => {
        const { service, writes } = setup();
        await refuses(create(service, period), message, writes);
    });

    it('create accepts exactly 12 months', async () => {
        await expect(create(setup().service, { validFrom: '2027-01-01', validUntil: '2028-01-01' })).resolves.toBeDefined();
    });

    it.each([
        ['no end date', { validUntil: null }],
        ['more than 12 months', { validFrom: new Date('2027-01-01'), validUntil: new Date('2029-01-01') }],
    ])('create-access refuses an old request with %s, and writes nothing', async (_name, stored) => {
        const { service, writes } = setup('VPN', stored);
        await refuses(grant(service), PERMANENT_REFUSED, writes);
    });

    it('create-access grants a VPN request with a valid period', async () => {
        const { service } = setup('VPN', { validFrom: new Date('2027-01-01'), validUntil: new Date('2027-12-31') });
        await expect(grant(service)).resolves.toMatchObject({ status: AccessRequestStatus.ACCESS_CREATED });
    });

    it.each(['WiFi', 'Website'])('leaves %s as it was: it may be permanent', async (typeName) => {
        const { service } = setup(typeName, { validUntil: null });
        await expect(create(service, {})).resolves.toBeDefined();
        await expect(grant(service)).resolves.toMatchObject({ status: AccessRequestStatus.ACCESS_CREATED });
    });
});

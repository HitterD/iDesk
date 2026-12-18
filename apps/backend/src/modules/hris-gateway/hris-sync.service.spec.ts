import * as bcrypt from 'bcrypt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Department } from '../users/entities/department.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { Site } from '../sites/entities/site.entity';
import { HrisEmployee, HrisGatewayAdapter } from './hris-gateway.adapter';
import { HrisSyncService } from './hris-sync.service';
import { PermissionsService } from '../permissions/permissions.service';
import { AuditService } from '../audit/audit.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DeactivationReason } from '../users/account-status';

const employee = (overrides: Partial<HrisEmployee> = {}): HrisEmployee => ({
    nik_hris: '00000024',
    nik_santos: '2130406',
    nama_karyawan: 'CHRISTHIN MAGDALENA',
    id_departemen: '2.0034',
    nama_departemen: 'PROCUREMENT',
    nama_jabatan: 'GENERAL MANAGER',
    email: 'christin@example.com',
    lokasi: 'SJA-1',
    tgl_keluar: null,
    ...overrides,
});

describe('HrisSyncService', () => {
    let service: HrisSyncService;
    let userRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };
    let gateway: { getEmployeesPage: jest.Mock; isConfigured: jest.Mock };

    beforeEach(async () => {
        userRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((entity) => entity),
            save: jest.fn(async (entity) => ({ id: 'user-1', ...entity })),
        };
        gateway = {
            getEmployeesPage: jest.fn(),
            isConfigured: jest.fn().mockReturnValue(true),
        };

        jest.spyOn(bcrypt, 'hash').mockResolvedValue('$2b$12$test-default-password-hash' as never);

        const module = await Test.createTestingModule({
            providers: [
                HrisSyncService,
                { provide: HrisGatewayAdapter, useValue: gateway },
                { provide: getRepositoryToken(User), useValue: userRepo },
                {
                    provide: getRepositoryToken(Site),
                    useValue: { find: jest.fn().mockResolvedValue([{ id: 'spj-id', code: 'SPJ' }, { id: 'krw-id', code: 'KRW' }]) },
                },
                {
                    provide: getRepositoryToken(Department),
                    useValue: {
                        findOne: jest.fn().mockResolvedValue(null),
                        create: jest.fn((entity) => entity),
                        save: jest.fn(async (entity) => ({ id: 'department-1', ...entity })),
                    },
                },
                {
                    provide: PermissionsService,
                    useValue: {
                        resolveDefaultPresetId: jest.fn().mockResolvedValue('preset-user'),
                        getPresetById: jest.fn().mockResolvedValue({ id: 'preset-user', name: 'User' }),
                        applyPresetToUser: jest.fn().mockResolvedValue({ applied: true, presetName: 'User' }),
                    },
                },
            ],
        }).compile();
        service = module.get(HrisSyncService);
    });

    afterEach(() => jest.restoreAllMocks());

    it('provisions an HRIS user with NIK, mapped site, department, and bcrypt default password', async () => {
        await service.provisionEmployee(employee());

        expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({
            employeeId: '00000024',
            fullName: 'CHRISTHIN MAGDALENA',
            email: 'christin@example.com',
            siteId: 'spj-id',
            departmentId: 'department-1',
            role: UserRole.USER,
            appliedPresetId: 'preset-user',
            appliedPresetName: 'User',
            password: '$2b$12$test-default-password-hash',
        }));
    });

    it.each([
        ['SECURITY & NETWORK INFRASTURCTURE AREA - SEPANJANG', UserRole.AGENT_OPERATIONAL_SUPPORT],
        ['INFORMATION SYSTEM DEVELOPMENT', UserRole.AGENT_ORACLE],
    ])('maps %s to %s', async (nama_departemen, role) => {
        await service.provisionEmployee(employee({ nama_departemen }));
        expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ role }));
    });

    it('does not create a user when no active default preset exists', async () => {
        const permissionsService = (service as any).permissionsService;
        permissionsService.resolveDefaultPresetId.mockResolvedValue(null);

        await expect(service.provisionEmployee(employee())).rejects.toThrow('No active default permission preset for role USER');
        expect(userRepo.save).not.toHaveBeenCalled();
    });

    it('uses NIK email fallback when HRIS email is blank or belongs to another user', async () => {
        await service.provisionEmployee(employee({ email: null }));
        expect(userRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ email: '00000024@hris.local' }));

        userRepo.findOne.mockImplementation(async ({ where }) => where.email === 'christin@example.com' ? { id: 'other-user' } : null);
        await service.provisionEmployee(employee());
        expect(userRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ email: '00000024@hris.local' }));
    });

    it('creates new, skips existing without modification, and skips departed employees', async () => {
        const existing = {
            id: 'existing-user',
            employeeId: '00000043',
            fullName: 'OLD NAME',
            email: 'admin-overridden@example.com',
            password: 'admin-password-hash',
            role: UserRole.ADMIN,
            isActive: false,
            siteId: 'spj-id',
            departmentId: 'old-department',
        };
        userRepo.findOne.mockImplementation(async ({ where }) => where.employeeId === '00000043' ? existing : null);
        gateway.getEmployeesPage.mockResolvedValueOnce({
            total: 3,
            data: [
                employee(),
                employee({ nik_hris: '00000043', nama_karyawan: 'NEW NAME', lokasi: 'SJA-2' }),
                employee({ nik_hris: '00000099', tgl_keluar: '2025-01-01T00:00:00.000Z' }),
            ],
        });

        await expect(service.syncAll()).resolves.toMatchObject({ created: 1, updated: 0, skipped: 2, errors: [] });
        // Existing user was skipped; save was only called for the newly created employee
        expect(userRepo.save).not.toHaveBeenCalledWith(expect.objectContaining({
            id: 'existing-user',
        }));
    });

    it('switches an HRIS-deactivated user back on when the roster lists the employee as active', async () => {
        const existing = { id: 'existing-user', employeeId: '00000043', fullName: 'X', isActive: false, deactivationReason: DeactivationReason.HRIS_DEPARTED };
        userRepo.findOne.mockImplementation(async ({ where }) => where.employeeId === '00000043' ? existing : null);
        (userRepo as any).update = jest.fn().mockResolvedValue(undefined);
        gateway.getEmployeesPage.mockResolvedValueOnce({ total: 1, data: [employee({ nik_hris: '00000043' })] });

        await expect(service.syncAll()).resolves.toMatchObject({ created: 0, updated: 1, skipped: 0 });
        expect((userRepo as any).update).toHaveBeenCalledWith('existing-user', expect.objectContaining({ isActive: true, deactivationReason: null }));
    });

    it('returns a page error without throwing when Gateway page fetch fails', async () => {
        gateway.getEmployeesPage.mockResolvedValue(null);
        await expect(service.syncAll()).resolves.toEqual({
            created: 0,
            updated: 0,
            skipped: 0,
            errors: ['page 1: fetch failed'],
        });
    });
});

describe('HrisSyncService.disableDepartedEmployees', () => {
    let service: HrisSyncService;
    let userRepo: { createQueryBuilder: jest.Mock; update: jest.Mock };
    let gateway: { getEmployeesPage: jest.Mock };
    let permissionsService: { resolveDefaultPresetId: jest.Mock; applyPresetToUser: jest.Mock };
    let audit: { logAsync: jest.Mock };
    let events: { emit: jest.Mock };
    let qb: { where: jest.Mock; andWhere: jest.Mock; orderBy: jest.Mock; getMany: jest.Mock };

    const activeUser = (overrides: Partial<User> = {}): User => ({
        id: 'user-1',
        employeeId: '00000024',
        fullName: 'Test User',
        email: 'user@example.com',
        role: UserRole.USER,
        appliedPresetId: 'preset-user',
        isActive: true,
        ...overrides,
    } as User);

    const departedUpdate = expect.objectContaining({
        isActive: false,
        deactivationReason: DeactivationReason.HRIS_DEPARTED,
        deactivatedBy: null,
        deactivatedAt: expect.any(Date),
        hashedRefreshToken: null,
    });

    beforeEach(async () => {
        qb = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };
        userRepo = {
            createQueryBuilder: jest.fn(() => qb),
            update: jest.fn().mockResolvedValue(undefined),
        };
        gateway = { getEmployeesPage: jest.fn() };
        permissionsService = {
            resolveDefaultPresetId: jest.fn().mockResolvedValue(null),
            applyPresetToUser: jest.fn(),
        };
        audit = { logAsync: jest.fn() };
        events = { emit: jest.fn() };

        const module = await Test.createTestingModule({
            providers: [
                HrisSyncService,
                { provide: HrisGatewayAdapter, useValue: gateway },
                { provide: getRepositoryToken(User), useValue: userRepo },
                { provide: getRepositoryToken(Site), useValue: { find: jest.fn().mockResolvedValue([]) } },
                { provide: getRepositoryToken(Department), useValue: { findOne: jest.fn(), save: jest.fn(), create: jest.fn() } },
                { provide: PermissionsService, useValue: permissionsService },
                { provide: AuditService, useValue: audit },
                { provide: EventEmitter2, useValue: events },
            ],
        }).compile();
        service = module.get(HrisSyncService);
    });

    it('only reports (never disables) a user whose NIK is missing from the roster', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({ total: 1, data: [{ nik_hris: '00000099', tgl_keluar: null }] });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary).toEqual({
            disabled: 0,
            missing: [expect.objectContaining({ id: 'user-1', employeeId: '00000024', fullName: 'Test User' })],
            errors: [],
        });
    });

    it('does not touch a user whose NIK is still present in the Gateway', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({ total: 1, data: [{ nik_hris: '00000024', tgl_keluar: null }] });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary).toEqual({ disabled: 0, missing: [], errors: [] });
    });

    it('matches a NIK written with stray spaces or another letter case', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({ total: 1, data: [{ nik_hris: ' sja00024 ', tgl_keluar: null }] });
        qb.getMany.mockResolvedValue([activeUser({ employeeId: 'SJA00024 ' })]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary).toEqual({ disabled: 0, missing: [], errors: [] });
    });

    it('disables a user HRIS lists with a leaving date, records the reason, audits and ends the sessions', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({
            total: 2,
            data: [
                { nik_hris: '00000024', tgl_keluar: '2025-01-01T00:00:00.000Z' },
                { nik_hris: '00000099', tgl_keluar: null },
            ],
        });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).toHaveBeenCalledWith('user-1', departedUpdate);
        expect(events.emit).toHaveBeenCalledWith('user.sessions.revoke', { userId: 'user-1' });
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            entityId: 'user-1',
            newValue: { isActive: false, reason: DeactivationReason.HRIS_DEPARTED },
        }));
        expect(summary.disabled).toBe(1);
    });

    it('keeps a rehired employee active when HRIS also has the old record with a leaving date', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({
            total: 2,
            data: [
                { nik_hris: '00000024', tgl_keluar: null },
                { nik_hris: '00000024', tgl_keluar: '2020-01-01T00:00:00.000Z' },
            ],
        });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary.disabled).toBe(0);
    });

    it('backfills appliedPresetId before disabling so preset is never left empty', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({
            total: 2,
            data: [
                { nik_hris: '00000024', tgl_keluar: '2025-01-01T00:00:00.000Z' },
                { nik_hris: '00000099', tgl_keluar: null },
            ],
        });
        qb.getMany.mockResolvedValue([activeUser({ appliedPresetId: null as any })]);
        permissionsService.resolveDefaultPresetId.mockResolvedValue('preset-user');

        await service.disableDepartedEmployees();

        expect(permissionsService.resolveDefaultPresetId).toHaveBeenCalledWith(UserRole.USER);
        expect(permissionsService.applyPresetToUser).toHaveBeenCalledWith('user-1', 'preset-user');
        expect(userRepo.update).toHaveBeenCalledWith('user-1', departedUpdate);
    });

    it('reports Gateway fetch failure without disabling anyone', async () => {
        gateway.getEmployeesPage.mockResolvedValue(null);

        const summary = await service.disableDepartedEmployees();

        expect(summary).toEqual({ disabled: 0, missing: [], errors: ['page 1: fetch failed'] });
        expect(userRepo.update).not.toHaveBeenCalled();
    });

    it('aborts instead of disabling everyone when the Gateway returns an empty roster', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({ total: 0, data: [] });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary.errors[0]).toMatch(/no active employees/);
    });

    it('aborts when the roster is truncated (fewer rows than the reported total)', async () => {
        gateway.getEmployeesPage
            .mockResolvedValueOnce({ total: 3, data: [{ nik_hris: '00000099', tgl_keluar: null }] })
            .mockResolvedValueOnce({ total: 3, data: [] });
        qb.getMany.mockResolvedValue([activeUser()]);

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary.errors[0]).toMatch(/truncated/);
    });

    it('aborts when more than 20% of linked users would be disabled at once', async () => {
        gateway.getEmployeesPage.mockResolvedValueOnce({
            total: 10,
            data: [
                { nik_hris: 'keep-0', tgl_keluar: null },
                ...Array.from({ length: 9 }, (_, i) => ({ nik_hris: `keep-${i + 1}`, tgl_keluar: '2025-01-01' })),
            ],
        });
        qb.getMany.mockResolvedValue(
            Array.from({ length: 10 }, (_, i) => activeUser({ id: `u-${i}`, employeeId: `keep-${i}` })),
        );

        const summary = await service.disableDepartedEmployees();

        expect(userRepo.update).not.toHaveBeenCalled();
        expect(summary.errors[0]).toMatch(/aborted: 9\/10/);
    });

    describe('accountCheck', () => {
        it('lists switched-off users HRIS has as active, and active users HRIS has no record of', async () => {
            gateway.getEmployeesPage.mockResolvedValueOnce({
                total: 3,
                data: [
                    { nik_hris: '00000024', tgl_keluar: null },
                    { nik_hris: '00000030', tgl_keluar: null },
                    { nik_hris: '00000031', tgl_keluar: '2025-01-01' },
                ],
            });
            qb.getMany.mockResolvedValue([
                activeUser({ id: 'off-but-employed', employeeId: '00000024', isActive: false, deactivationReason: null }),
                activeUser({ id: 'on-and-employed', employeeId: '00000030' }),
                activeUser({ id: 'off-and-left', employeeId: '00000031', isActive: false }),
                activeUser({ id: 'on-not-in-hris', employeeId: '00000077' }),
            ]);

            const check = await service.accountCheck();

            expect(check.activeEmployees).toBe(2);
            expect(check.reactivationCandidates.map((u) => u.id)).toEqual(['off-but-employed']);
            expect(check.missingFromHris.map((u) => u.id)).toEqual(['on-not-in-hris']);
            expect(userRepo.update).not.toHaveBeenCalled();
        });

        it('returns the Gateway error and no lists when the roster cannot be read', async () => {
            gateway.getEmployeesPage.mockResolvedValue(null);

            await expect(service.accountCheck()).resolves.toEqual({
                activeEmployees: 0,
                reactivationCandidates: [],
                missingFromHris: [],
                errors: ['page 1: fetch failed'],
            });
        });
    });

    describe('reactivateIfHrisDeactivated', () => {
        it('switches back on an account the HRIS sweep switched off', async () => {
            const user = activeUser({ isActive: false, deactivationReason: DeactivationReason.HRIS_DEPARTED });

            await expect(service.reactivateIfHrisDeactivated(user, 'sync')).resolves.toBe(true);

            expect(userRepo.update).toHaveBeenCalledWith('user-1', {
                isActive: true, deactivatedAt: null, deactivatedBy: null, deactivationReason: null,
            });
            expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'user-1', newValue: { isActive: true } }));
        });

        it.each([DeactivationReason.ADMIN, DeactivationReason.BULK, DeactivationReason.IMPORT, null])(
            'leaves an account switched off with reason %s alone',
            async (deactivationReason) => {
                const user = activeUser({ isActive: false, deactivationReason });

                await expect(service.reactivateIfHrisDeactivated(user, 'login')).resolves.toBe(false);
                expect(userRepo.update).not.toHaveBeenCalled();
            },
        );
    });
});

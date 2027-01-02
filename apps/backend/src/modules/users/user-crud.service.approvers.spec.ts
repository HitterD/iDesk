import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import { UserCrudService } from './user-crud.service';

const makeQueryBuilder = (rows: unknown[] = []) => ({
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
});

const makeService = (qb: ReturnType<typeof makeQueryBuilder>) => {
    const userRepo = { createQueryBuilder: jest.fn(() => qb) };
    return new UserCrudService(
        userRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
    );
};

const makeRawUser = (overrides: Record<string, unknown> = {}) => {
    const user = new User();
    Object.assign(user, {
        id: 'u-1',
        fullName: 'Budi Santoso',
        email: 'budi@example.test',
        jobTitle: 'IT Manager',
        avatarUrl: '/uploads/avatars/budi.png',
        role: UserRole.MANAGER,
        isActive: true,
        employeeId: '00012345',
        password: 'hashed-password',
        passwordHash: 'bcrypt-hash',
        hashedRefreshToken: 'hashed-refresh-token',
        refreshToken: 'raw-refresh-token',
        resetToken: 'reset-tok',
        otp: '123456',
        twoFactorEnabled: true,
        twoFactorSecret: 'secret-2fa',
        signaturePath: 'signatures/budi.png',
        signatureData: 'data:image/png;base64,abc',
        eformSignature: 'sig-ref',
        signatureUpdatedAt: new Date('2026-01-01T00:00:00Z'),
        appliedPresetId: 'preset-1',
        appliedPresetName: 'Manager Preset',
        appliedPreset: { id: 'preset-1', name: 'Manager Preset' },
        phoneNumber: '08123456789',
        emailOverriddenAt: new Date('2026-01-01T00:00:00Z'),
        emailOverriddenBy: 'admin-1',
        eformSignerMode: 'AUTO',
        deactivatedAt: null,
        deactivatedBy: null,
        deactivationReason: null,
        lastActiveAt: new Date('2026-01-02T00:00:00Z'),
        mustChangePassword: false,
        guidebookAcknowledgedAt: new Date('2026-01-02T00:00:00Z'),
        appraisalPoints: 42,
        departmentId: 'dept-1',
        siteId: 'site-1',
        createdAt: new Date('2025-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-02T00:00:00Z'),
        department: {
            id: 'dept-1',
            name: 'Information Technology',
            code: 'IT',
            description: 'Internal dept description',
            createdAt: new Date('2025-01-01T00:00:00Z'),
        },
        ...overrides,
    });
    return user;
};

describe('UserCrudService.getApprovers', () => {
    const ALLOWED_KEYS = ['avatarUrl', 'department', 'email', 'fullName', 'id', 'jobTitle'];
    const FORBIDDEN_KEYS = [
        'employeeId',
        'password',
        'passwordHash',
        'hashedRefreshToken',
        'refreshToken',
        'resetToken',
        'otp',
        'twoFactorEnabled',
        'twoFactorSecret',
        'signaturePath',
        'signatureData',
        'eformSignature',
        'hasSignature',
        'signatureUpdatedAt',
        'appliedPreset',
        'appliedPresetId',
        'appliedPresetName',
        'phoneNumber',
        'emailOverriddenAt',
        'emailOverriddenBy',
        'eformSignerMode',
        'deactivatedAt',
        'deactivatedBy',
        'deactivationReason',
        'lastActiveAt',
        'mustChangePassword',
        'guidebookAcknowledgedAt',
        'appraisalPoints',
        'role',
        'isActive',
        'siteId',
        'departmentId',
        'createdAt',
        'updatedAt',
    ];

    it('returns strictly projected safe fields and strips employeeId and internal fields', async () => {
        const qb = makeQueryBuilder([
            makeRawUser(),
            makeRawUser({
                id: 'u-2',
                fullName: 'Siti Rahma',
                email: 'siti@example.test',
                jobTitle: undefined,
                avatarUrl: undefined,
                department: null,
            }),
        ]);
        const service = makeService(qb);

        const result = await service.getApprovers();
        const serialized = JSON.parse(JSON.stringify(result));

        expect(result).toHaveLength(2);
        expect(Object.keys(result[0]).sort()).toEqual(ALLOWED_KEYS);
        expect(Object.keys(serialized[0]).sort()).toEqual(ALLOWED_KEYS);
        expect(result[0]).toEqual({
            id: 'u-1',
            fullName: 'Budi Santoso',
            email: 'budi@example.test',
            jobTitle: 'IT Manager',
            avatarUrl: '/uploads/avatars/budi.png',
            department: {
                id: 'dept-1',
                name: 'Information Technology',
            },
        });
        expect(Object.keys(result[0].department!).sort()).toEqual(['id', 'name']);

        expect(result[1]).toEqual({
            id: 'u-2',
            fullName: 'Siti Rahma',
            email: 'siti@example.test',
            jobTitle: null,
            avatarUrl: null,
            department: null,
        });

        for (const key of FORBIDDEN_KEYS) {
            expect(result[0]).not.toHaveProperty(key);
            expect(serialized[0]).not.toHaveProperty(key);
            expect((result[0] as unknown as Record<string, unknown>)[key]).toBeUndefined();
        }
    });

    it('uses explicit safe select projection with leftJoin and keeps active filter and name sort', async () => {
        const qb = makeQueryBuilder([]);
        const service = makeService(qb);

        await service.getApprovers();

        expect(qb.leftJoin).toHaveBeenCalledWith('user.department', 'department');
        expect(qb.leftJoinAndSelect).not.toHaveBeenCalled();
        expect(qb.select).toHaveBeenCalledWith([
            'user.id',
            'user.fullName',
            'user.email',
            'user.jobTitle',
            'user.avatarUrl',
            'department.id',
            'department.name',
        ]);
        expect(qb.where).toHaveBeenCalledWith('user.isActive = :active', { active: true });
        expect(qb.orderBy).toHaveBeenCalledWith('user.fullName', 'ASC');
        expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('applies exclude filter when excludeId is provided', async () => {
        const qb = makeQueryBuilder([]);
        const service = makeService(qb);

        await service.getApprovers('current-user-id');

        expect(qb.andWhere).toHaveBeenCalledWith('user.id != :excludeId', {
            excludeId: 'current-user-id',
        });
    });
});

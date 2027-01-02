import { UserCrudService } from './user-crud.service';
import { UserRole } from './enums/user-role.enum';

const makeService = (userRepo: unknown) => new UserCrudService(
    userRepo as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
);

const makeListRepo = () => {
    const dataQb = makeQueryBuilder();
    const roleCountsQb = makeQueryBuilder();
    const siteCountsQb = makeQueryBuilder();
    const userRepo = {
        createQueryBuilder: jest.fn()
            .mockReturnValueOnce(dataQb)
            .mockReturnValueOnce(roleCountsQb)
            .mockReturnValueOnce(siteCountsQb),
    };
    return { userRepo, dataQb, roleCountsQb, siteCountsQb };
};

const makeQueryBuilder = (overrides: Record<string, unknown> = {}) => {
    const queryBuilder = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getMany: jest.fn().mockResolvedValue([]),
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue({}),
        setParameter: jest.fn().mockReturnThis(),
        ...overrides,
    };

    return queryBuilder;
};

describe('UserCrudService list filter scopes', () => {
    it('returns role and site counts from the active search scope', async () => {
        const dataQb = makeQueryBuilder({
            getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'user-1' }], 1]),
        });
        const roleCountsQb = makeQueryBuilder({
            getRawMany: jest.fn().mockResolvedValue([
                { role: UserRole.AGENT, count: '3' },
                { role: UserRole.USER, count: '7' },
            ]),
        });
        const siteCountsQb = makeQueryBuilder({
            getRawMany: jest.fn().mockResolvedValue([
                { siteCode: 'JKT', count: '6' },
                { siteCode: 'SMG', count: '4' },
            ]),
        });
        const userRepo = {
            createQueryBuilder: jest.fn()
                .mockReturnValueOnce(dataQb)
                .mockReturnValueOnce(roleCountsQb)
                .mockReturnValueOnce(siteCountsQb),
        };
        const service = new UserCrudService(
            userRepo as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );

        const result = await service.findAll({
            search: 'budi',
            siteCode: 'JKT',
            role: UserRole.AGENT,
        });

        expect(result.meta.roleCounts).toEqual({
            [UserRole.AGENT]: 3,
            [UserRole.USER]: 7,
        });
        expect(result.meta.siteCounts).toEqual({ JKT: 6, SMG: 4 });
        expect(roleCountsQb.andWhere).toHaveBeenCalledWith(
            '(user.fullName ILIKE :search OR user.email ILIKE :search)',
            { search: '%budi%' },
        );
        expect(roleCountsQb.andWhere).toHaveBeenCalledWith('site.code = :siteCode', { siteCode: 'JKT' });
        expect(roleCountsQb.andWhere).not.toHaveBeenCalledWith('user.role = :role', { role: UserRole.AGENT });
        expect(siteCountsQb.andWhere).toHaveBeenCalledWith('user.role = :role', { role: UserRole.AGENT });
        expect(siteCountsQb.andWhere).not.toHaveBeenCalledWith('site.code = :siteCode', { siteCode: 'JKT' });
    });

    it('applies search, site, and role filters to agent stats', async () => {
        const agentQb = makeQueryBuilder({ getMany: jest.fn().mockResolvedValue([]) });
        const userRepo = { createQueryBuilder: jest.fn().mockReturnValue(agentQb) };
        const service = new UserCrudService(
            userRepo as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );

        await (service as any).getAgentStats({
            search: 'budi',
            siteCode: 'JKT',
            role: UserRole.AGENT_OPERATIONAL_SUPPORT,
        });

        expect(agentQb.andWhere).toHaveBeenCalledWith(
            '(user.fullName ILIKE :search OR user.email ILIKE :search)',
            { search: '%budi%' },
        );
        expect(agentQb.andWhere).toHaveBeenCalledWith('site.code = :siteCode', { siteCode: 'JKT' });
        expect(agentQb.andWhere).toHaveBeenCalledWith('user.role = :role', {
            role: UserRole.AGENT_OPERATIONAL_SUPPORT,
        });
    });

    it('searches by NIK and puts the exact NIK first', async () => {
        const { userRepo, dataQb, roleCountsQb } = makeListRepo();

        await makeService(userRepo).findAll({ search: '00000024' });

        expect(dataQb.andWhere).toHaveBeenCalledWith(
            "LTRIM(user.employeeId, '0') LIKE :nikPrefix",
            { nikPrefix: '24%', nikExact: '24' },
        );
        expect(roleCountsQb.andWhere).toHaveBeenCalledWith(
            "LTRIM(user.employeeId, '0') LIKE :nikPrefix",
            { nikPrefix: '24%', nikExact: '24' },
        );
        expect(dataQb.addSelect).toHaveBeenCalledWith(
            "CASE WHEN LTRIM(user.employeeId, '0') = :nikExact THEN 0 ELSE 1 END",
            'nik_rank',
        );
        expect(dataQb.orderBy).toHaveBeenCalledWith('nik_rank', 'ASC');
        expect(dataQb.addOrderBy).toHaveBeenCalledWith('user.employeeId', 'ASC');
    });

    it('keeps the requested sort for a name search', async () => {
        const { userRepo, dataQb } = makeListRepo();

        await makeService(userRepo).findAll({ search: 'budi', sortBy: 'email', sortOrder: 'DESC' });

        expect(dataQb.orderBy).toHaveBeenCalledWith('user.email', 'DESC');
        expect(dataQb.addSelect).not.toHaveBeenCalled();
    });

    it('filters by account status in the list and its counts', async () => {
        const { userRepo, dataQb, roleCountsQb, siteCountsQb } = makeListRepo();

        await makeService(userRepo).findAll({ status: 'active' });

        for (const qb of [dataQb, roleCountsQb, siteCountsQb]) {
            expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', { isActive: true });
        }
    });

    it('shows every account when status is all or absent', async () => {
        for (const status of ['all', undefined] as const) {
            const { userRepo, dataQb } = makeListRepo();
            await makeService(userRepo).findAll({ status });
            expect(dataQb.andWhere).not.toHaveBeenCalledWith('user.isActive = :isActive', expect.anything());
        }
    });

    it('filters by a list of roles, but not in the role counts', async () => {
        const { userRepo, dataQb, roleCountsQb } = makeListRepo();

        await makeService(userRepo).findAll({ roles: `${UserRole.AGENT},${UserRole.AGENT_ORACLE},BOGUS` });

        expect(dataQb.andWhere).toHaveBeenCalledWith('user.role IN (:...roleList)', {
            roleList: [UserRole.AGENT, UserRole.AGENT_ORACLE],
        });
        expect(roleCountsQb.andWhere).not.toHaveBeenCalledWith('user.role IN (:...roleList)', expect.anything());
    });

    it('narrows the list and its counts to a segment', async () => {
        const { userRepo, dataQb, roleCountsQb, siteCountsQb } = makeListRepo();

        await makeService(userRepo).findAll({ segment: 'never-logged-in' });

        for (const qb of [dataQb, roleCountsQb, siteCountsQb]) {
            expect(qb.andWhere).toHaveBeenCalledWith('user.lastActiveAt IS NULL', {});
        }
    });

    it('sorts by last login with never-logged-in accounts as the longest absence', async () => {
        for (const [order, nulls] of [['DESC', 'NULLS LAST'], ['ASC', 'NULLS FIRST']] as const) {
            const { userRepo, dataQb } = makeListRepo();
            await makeService(userRepo).findAll({ sortBy: 'lastActiveAt', sortOrder: order });
            expect(dataQb.orderBy).toHaveBeenCalledWith('user.lastActiveAt', order, nulls);
        }
    });

    it('falls back to the name for an unknown sort field and always ends on the id', async () => {
        const { userRepo, dataQb } = makeListRepo();

        await makeService(userRepo).findAll({ sortBy: 'password' });

        expect(dataQb.orderBy).toHaveBeenCalledWith('user.fullName', 'ASC');
        expect(dataQb.addOrderBy).toHaveBeenLastCalledWith('user.id', 'ASC');
    });

    it('counts the segments only when asked', async () => {
        const plain = makeListRepo();
        const without = await makeService(plain.userRepo).findAll();
        expect(without.meta).not.toHaveProperty('segmentCounts');
        expect(plain.userRepo.createQueryBuilder).toHaveBeenCalledTimes(3);

        const counted = makeListRepo();
        counted.userRepo.createQueryBuilder.mockReturnValueOnce(makeQueryBuilder({
            getRawOne: jest.fn().mockResolvedValue({ active: '9', inactive: '2', staff: '4', 'preset-mismatch': '1', 'never-logged-in': '3', 'stale-login': '0' }),
        }));
        const result = await makeService(counted.userRepo).findAll({ withSegmentCounts: true });
        expect(result.meta.segmentCounts).toEqual({ active: 9, inactive: 2, staff: 4, 'preset-mismatch': 1, 'never-logged-in': 3, 'stale-login': 0 });
    });

    it('applies resolved default preset after admin creates a user without presetId', async () => {
        const userRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((entity) => entity),
            save: jest.fn(async (entity) => ({ id: 'user-1', ...entity })),
        };
        const permissionsService = {
            resolveDefaultPresetId: jest.fn().mockResolvedValue('oracle-preset'),
            applyPresetToUser: jest.fn().mockResolvedValue({ applied: true, presetName: 'Agent Oracle' }),
        };
        const service = new UserCrudService(
            userRepo as never,
            {} as never,
            {} as never,
            {} as never,
            { send: jest.fn() } as never,
            { logAsync: jest.fn() } as never,
            permissionsService as never,
        );

        const createdUser = await service.createUser({
            fullName: 'New User',
            email: 'new@example.com',
            role: UserRole.AGENT_ORACLE,
            autoGeneratePassword: true,
        });

        expect(permissionsService.resolveDefaultPresetId).toHaveBeenCalledWith(UserRole.AGENT_ORACLE);
        expect(permissionsService.applyPresetToUser).toHaveBeenCalledWith('user-1', 'oracle-preset');
        expect(createdUser).toMatchObject({ appliedPresetId: 'oracle-preset', appliedPresetName: 'Agent Oracle' });
    });
});

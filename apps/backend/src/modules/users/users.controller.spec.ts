import { BadRequestException } from '@nestjs/common';
import { UsersController } from './users.controller';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';

describe('UsersController Oracle assignee scope & personal signature endpoints', () => {
    it('restricts AGENT_ORACLE agent lookup to Oracle agents and admins', async () => {
        const usersService = { getAgents: jest.fn().mockResolvedValue([]) };
        const controller = new UsersController(usersService as never, {} as never);

        await (controller as any).getAgents(
            undefined,
            'ORACLE_REQUEST',
            'ORACLE_REQUEST',
            { user: { role: UserRole.AGENT_ORACLE } },
        );

        expect(usersService.getAgents).toHaveBeenCalledWith(
            undefined,
            UserRole.AGENT_ORACLE,
            'ORACLE_REQUEST',
            'ORACLE_REQUEST',
            undefined,
            undefined,
        );
    });

    it('reads, saves, and deletes only the authenticated owner signature and rejects invalid magic bytes', async () => {
        const sigService = {
            getOwnerSignatureFile: jest.fn().mockResolvedValue({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }),
            saveSignature: jest.fn().mockResolvedValue({ hasSignature: true }),
            deleteSignature: jest.fn().mockResolvedValue({ deleted: true }),
            getMetadata: jest.fn().mockResolvedValue({ hasSignature: true }),
        };
        const controller = new UsersController({} as never, {} as never, undefined, sigService as never);
        const res: any = { set: jest.fn(), send: jest.fn((b) => b) };

        await controller.getMySignature({ user: { userId: 'user-a' } }, res);
        expect(sigService.getOwnerSignatureFile).toHaveBeenCalledWith('user-a');
        expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ 'Content-Type': 'image/png' }));

        const spoofedFile = { originalname: 'sig.png', buffer: Buffer.from('NOT_A_PNG_FILE') } as Express.Multer.File;
        await expect(
            controller.saveMySignature({ user: { userId: 'user-a' } }, spoofedFile, {}),
        ).rejects.toThrow(BadRequestException);

        await controller.deleteMySignature({ user: { userId: 'user-a' } });
        expect(sigService.deleteSignature).toHaveBeenCalledWith('user-a', expect.anything());
    });

    it('strips signaturePath and exposes boolean hasSignature in User.toJSON()', () => {
        const user = Object.assign(new User(), {
            id: 'u1',
            fullName: 'A',
            password: 'secret',
            hashedRefreshToken: 'rt',
            signaturePath: 'user-signatures/u1.png',
        });
        const json = JSON.parse(JSON.stringify(user));
        expect(json.signaturePath).toBeUndefined();
        expect(json.password).toBeUndefined();
        expect(json.hasSignature).toBe(true);
    });
});

describe('UsersController.searchRequesters scope', () => {
    const make = () => {
        const usersService = { searchRequesters: jest.fn().mockResolvedValue([]) };
        return { usersService, controller: new UsersController(usersService as never, {} as never) };
    };

    it('locks site-bound staff to their own site and ignores siteId and dev queue', async () => {
        const { usersService, controller } = make();
        await controller.searchRequesters({ user: { role: UserRole.AGENT, siteId: 'site-1' } }, 'bud', '10', 'site-2', undefined, 'oracle');
        expect(usersService.searchRequesters).toHaveBeenCalledWith({
            q: 'bud',
            limit: 10,
            role: UserRole.AGENT,
            siteId: 'site-1',
            crossSite: false,
            queue: undefined,
            ids: undefined,
        });
    });

    it('lets cross-site roles choose a site', async () => {
        const { usersService, controller } = make();
        await controller.searchRequesters({ user: { role: UserRole.MANAGER, siteId: null } }, undefined, undefined, 'site-2', undefined, 'oracle');
        expect(usersService.searchRequesters).toHaveBeenCalledWith({
            q: undefined,
            limit: undefined,
            role: UserRole.MANAGER,
            siteId: 'site-2',
            crossSite: true,
            queue: undefined,
            ids: undefined,
        });
    });

    it('forwards authorized dev queue for dev roles while keeping crossSite false', async () => {
        const { usersService, controller } = make();
        await controller.searchRequesters({ user: { role: UserRole.AGENT_ORACLE, siteId: 'site-1' } }, 'krw', '20', 'site-2', undefined, 'oracle');
        expect(usersService.searchRequesters).toHaveBeenCalledWith({
            q: 'krw',
            limit: 20,
            role: UserRole.AGENT_ORACLE,
            siteId: 'site-1',
            crossSite: false,
            queue: 'oracle',
            ids: undefined,
        });
    });
});

describe('UsersController export', () => {
    const response = () => ({ json: jest.fn(), send: jest.fn(), setHeader: jest.fn() });

    it('sends the CSV itself, with the filters of the list', async () => {
        const usersService = { exportUsers: jest.fn().mockResolvedValue({ data: 'x', filename: 'users.csv' }) };
        const controller = new UsersController(usersService as never, {} as never);
        const res = response();

        await controller.exportUsers({ site: 'AAA', fields: 'email, fullName', status: 'active', segment: 'staff' }, res as never);

        expect(usersService.exportUsers).toHaveBeenCalledWith(['email', 'fullName'], { siteCode: 'AAA', status: 'active', segment: 'staff' });
        expect(res.json).toHaveBeenCalledWith({ data: 'x', filename: 'users.csv' });
    });

    it('keeps exporting every account for callers that send no filter', async () => {
        const usersService = { exportUsersXlsx: jest.fn().mockResolvedValue(Buffer.from('x')) };
        const controller = new UsersController(usersService as never, {} as never);

        await controller.exportUsers({ format: 'xlsx' }, response() as never);

        expect(usersService.exportUsersXlsx).toHaveBeenCalledWith('ALL', [], { siteCode: 'ALL' });
    });

    it('exports only the checked users', async () => {
        const usersService = { exportUsers: jest.fn().mockResolvedValue({ data: 'x', filename: 'users.csv' }) };
        const controller = new UsersController(usersService as never, {} as never);

        await controller.exportSelectedUsers({ format: 'csv', userIds: ['u1'] }, response() as never);

        expect(usersService.exportUsers).toHaveBeenCalledWith([], { userIds: ['u1'] });
    });
});

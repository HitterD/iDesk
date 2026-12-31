import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UserRole } from './enums/user-role.enum';
import { UserCrudService } from './user-crud.service';

const PRESETS: Record<string, string> = { 'p-user': 'User', 'p-zoom': 'User Zoom', 'p-agent': 'Agent' };
const DEFAULTS: Partial<Record<UserRole, string>> = { [UserRole.USER]: 'p-user', [UserRole.AGENT]: 'p-agent' };

const build = () => {
    const row: Record<string, unknown> = {
        id: 'u1', fullName: 'CONTOH', email: 'c@x.test', role: UserRole.AGENT, isActive: true, appliedPresetId: 'p-agent', appliedPresetName: 'Agent',
    };
    const calls: string[] = [];
    const repo = {
        findOne: jest.fn(async () => ({ ...row })),
        update: jest.fn(async (_id: unknown, change: object) => { calls.push('update'); Object.assign(row, change); }),
    };
    const permissions = {
        resolveDefaultPresetId: jest.fn(async (role: UserRole) => DEFAULTS[role] ?? null),
        getPresetById: jest.fn(async (id: string) => {
            if (!PRESETS[id]) throw new NotFoundException();
            return { id, name: PRESETS[id] };
        }),
        applyPresetToUser: jest.fn(async () => { calls.push('applyPreset'); }),
        removePresetFromUser: jest.fn(),
    };
    const audit = { logAsync: jest.fn() };
    const events = { emit: jest.fn(() => { calls.push('revoke'); }) };
    const service = new UserCrudService(
        repo as any, {} as any, {} as any, {} as any, {} as any, audit as any, permissions as any,
        undefined, undefined, undefined, undefined, events as any,
    );
    return { service, row, repo, permissions, audit, events, calls };
};

describe('role change', () => {
    it('moves the preset to the default of the new role, in the same write', async () => {
        const { service, repo, permissions, events } = build();

        await service.updateRole('u1', UserRole.USER, 'admin-1');

        expect(repo.update).toHaveBeenCalledWith('u1', expect.objectContaining({ role: UserRole.USER, appliedPresetId: 'p-user', appliedPresetName: 'User' }));
        expect(permissions.applyPresetToUser).toHaveBeenCalledWith('u1', 'p-user');
        expect(events.emit).toHaveBeenCalledWith('user.sessions.revoke', { userId: 'u1' });
    });

    it('does the same through Edit User', async () => {
        const { service, row } = build();
        await service.updateUserByAdmin('u1', { fullName: 'CONTOH', role: UserRole.USER }, 'admin-1');
        expect(row).toMatchObject({ role: UserRole.USER, appliedPresetId: 'p-user' });
    });

    it('uses the preset that was asked for, and never writes it as a user column', async () => {
        const { service, row } = build();
        await service.updateRole('u1', UserRole.USER, 'admin-1', 'p-zoom');
        expect(row).toMatchObject({ role: UserRole.USER, appliedPresetId: 'p-zoom', appliedPresetName: 'User Zoom' });
        expect(row).not.toHaveProperty('presetId');
    });

    it('writes one audit entry with the old and new role and preset', async () => {
        const { service, audit } = build();
        await service.updateRole('u1', UserRole.USER, 'admin-1');
        expect(audit.logAsync).toHaveBeenCalledTimes(1);
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'admin-1', action: 'USER_ROLE_CHANGE', description: 'Role changed for CONTOH: AGENT → USER · Preset: Agent → User',
            oldValue: expect.objectContaining({ presetName: 'Agent' }), newValue: expect.objectContaining({ presetName: 'User' }),
        }));
    });

    it('ends the sessions before the slower preset rows are rewritten', async () => {
        const { service, calls } = build();
        await service.updateRole('u1', UserRole.USER, 'admin-1');
        expect(calls.indexOf('revoke')).toBeLessThan(calls.indexOf('applyPreset'));
    });

    it('clears the old preset when the new role has no default', async () => {
        const { service, row, permissions } = build();
        await service.updateRole('u1', UserRole.MANAGER, 'admin-1');
        expect(row).toMatchObject({ role: UserRole.MANAGER, appliedPresetId: null, appliedPresetName: null });
        expect(permissions.removePresetFromUser).toHaveBeenCalledWith('u1');
    });

    it('changes nothing when the preset does not exist, or when an admin picks their own account', async () => {
        const { service, repo } = build();
        await expect(service.updateRole('u1', UserRole.USER, 'admin-1', 'gone')).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.updateRole('u1', UserRole.USER, 'u1')).rejects.toBeInstanceOf(ForbiddenException);
        expect(repo.update).not.toHaveBeenCalled();
    });

    it('leaves the preset alone when the role stays the same', async () => {
        const { service, row, permissions } = build();
        await service.updateUserByAdmin('u1', { role: UserRole.AGENT, presetId: 'p-zoom' }, 'admin-1');
        expect(row).toMatchObject({ appliedPresetId: 'p-agent' });
        expect(permissions.applyPresetToUser).not.toHaveBeenCalled();
    });

    it('refuses a role that does not exist', async () => {
        const problems = async (body: object) => (await validate(plainToInstance(UpdateUserRoleDto, body))).map((e) => e.property);
        expect(await problems({ role: 'SUPERUSER' })).toEqual(['role']);
        expect(await problems({})).toEqual(['role']);
        expect(await problems({ role: 'USER', presetId: 'x' })).toEqual(['presetId']);
        expect(await problems({ role: 'USER' })).toEqual([]);
    });
});

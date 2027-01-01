import { UserCrudService } from './user-crud.service';
import { DeactivationReason } from './account-status';

describe('UserCrudService account status', () => {
    const build = (users: Array<{ id: string; fullName: string; isActive: boolean }>) => {
        const userRepo = {
            find: jest.fn().mockResolvedValue(users),
            findOne: jest.fn(async ({ where }) => users.find((u) => u.id === where.id) ?? null),
            update: jest.fn().mockResolvedValue({ affected: users.length }),
        };
        const audit = { logAsync: jest.fn() };
        const events = { emit: jest.fn() };
        const service = new UserCrudService(
            userRepo as any, {} as any, {} as any, {} as any, {} as any,
            audit as any, {} as any, undefined, undefined, undefined, undefined, events as any,
        );
        return { service, userRepo, audit, events };
    };

    it('records who switched an account off and why, and ends its sessions', async () => {
        const { service, userRepo, audit, events } = build([{ id: 'u1', fullName: 'A', isActive: true }]);

        await service.toggleUserStatus('u1', false, 'admin-1');

        expect(userRepo.update).toHaveBeenCalledWith('u1', expect.objectContaining({
            isActive: false, deactivationReason: DeactivationReason.ADMIN, deactivatedBy: 'admin-1', deactivatedAt: expect.any(Date),
        }));
        expect(events.emit).toHaveBeenCalledWith('user.sessions.revoke', { userId: 'u1' });
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ userId: 'admin-1', entityId: 'u1' }));
    });

    it('clears the deactivation record when an account is switched back on', async () => {
        const { service, userRepo } = build([{ id: 'u1', fullName: 'A', isActive: false }]);

        await service.toggleUserStatus('u1', true, 'admin-1');

        expect(userRepo.update).toHaveBeenCalledWith('u1', {
            isActive: true, deactivatedAt: null, deactivatedBy: null, deactivationReason: null,
        });
    });

    it('bulk: changes and audits only the accounts whose status changes', async () => {
        const { service, userRepo, audit } = build([{ id: 'u1', fullName: 'A', isActive: true }]);

        const result = await service.bulkUpdateStatus(['u1', 'u-already-off'], false, 'admin-1');

        expect(userRepo.find).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ isActive: true }),
        }));
        const [criteria, fields] = userRepo.update.mock.calls[0];
        expect(criteria.id.value).toEqual(['u1']);
        expect(fields).toMatchObject({ isActive: false, deactivationReason: DeactivationReason.BULK, deactivatedBy: 'admin-1' });
        expect(audit.logAsync).toHaveBeenCalledTimes(1);
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'u1', userId: 'admin-1' }));
        expect(result).toEqual({ success: true, updated: 1 });
    });

    it('bulk: writes nothing when no status changes', async () => {
        const { service, userRepo, audit } = build([]);

        await expect(service.bulkUpdateStatus(['u1'], true, 'admin-1')).resolves.toEqual({ success: true, updated: 0 });
        expect(userRepo.update).not.toHaveBeenCalled();
        expect(audit.logAsync).not.toHaveBeenCalled();
    });

    it('never switches off the account of the admin who asks', async () => {
        const { service, userRepo } = build([{ id: 'admin-1', fullName: 'A', isActive: true }]);

        await expect(service.toggleUserStatus('admin-1', false, 'admin-1')).rejects.toThrow('Akunmu sendiri');
        await service.bulkUpdateStatus(['admin-1', 'u2'], false, 'admin-1');
        expect(userRepo.find.mock.calls[0][0].where.id.value).toEqual(['u2']);
    });
});

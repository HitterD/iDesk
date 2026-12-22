import { SlaConfigService } from './sla-config.service';

describe('SlaConfigService.update', () => {
    const make = () => {
        const repo = { update: jest.fn().mockResolvedValue(undefined), findOne: jest.fn().mockResolvedValue({ id: 'a' }) };
        const audit = { logAsync: jest.fn() };
        const cache = { delAsync: jest.fn().mockResolvedValue(undefined) };
        const service = new SlaConfigService(audit as never, repo as never, cache as never);
        return { service, repo, audit };
    };

    it('saves the first-response target together with the resolution target', async () => {
        const { service, repo } = make();
        await service.update('a', { responseTimeMinutes: 120, resolutionTimeMinutes: 2160, businessHoursOnly: false }, 'u1');
        expect(repo.update).toHaveBeenCalledWith('a', { responseTimeMinutes: 120, resolutionTimeMinutes: 2160, businessHoursOnly: false });
    });

    it('leaves fields that were not sent untouched', async () => {
        const { service, repo } = make();
        await service.update('a', { responseTimeMinutes: 30 });
        expect(repo.update).toHaveBeenCalledWith('a', { responseTimeMinutes: 30 });
    });

    it('writes nothing when the body is empty', async () => {
        const { service, repo } = make();
        await service.update('a', {});
        expect(repo.update).not.toHaveBeenCalled();
    });
});

describe('SlaConfigService create/remove', () => {
    const make = (existing: unknown = null) => {
        const repo = {
            findOne: jest.fn().mockResolvedValue(existing), create: jest.fn((row) => row),
            save: jest.fn(async (row) => ({ id: 'new', ...row })), delete: jest.fn().mockResolvedValue(undefined),
        };
        const audit = { logAsync: jest.fn() };
        const cache = { delAsync: jest.fn().mockResolvedValue(undefined) };
        return { service: new SlaConfigService(audit as never, repo as never, cache as never), repo, audit, cache };
    };

    it('creates an upper-case priority, audits it and drops the cached list', async () => {
        const { service, repo, audit, cache } = make();
        await service.create({ priority: ' vip ', resolutionTimeMinutes: 540, responseTimeMinutes: 60, businessHoursOnly: false }, 'u1');
        expect(repo.save).toHaveBeenCalledWith({ priority: 'VIP', resolutionTimeMinutes: 540, responseTimeMinutes: 60, businessHoursOnly: false });
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', entityId: 'new' }));
        expect(cache.delAsync).toHaveBeenCalled();
    });

    it('refuses a priority that already exists', async () => {
        const { service, repo } = make({ id: 'a' });
        await expect(service.create({ priority: 'HIGH', resolutionTimeMinutes: 540 })).rejects.toThrow('already exists');
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('deletes, audits and drops the cached list', async () => {
        const { service, repo, audit, cache } = make();
        await service.remove('a', 'u1');
        expect(repo.delete).toHaveBeenCalledWith('a');
        expect(audit.logAsync).toHaveBeenCalled();
        expect(cache.delAsync).toHaveBeenCalled();
    });
});

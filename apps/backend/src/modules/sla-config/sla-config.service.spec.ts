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

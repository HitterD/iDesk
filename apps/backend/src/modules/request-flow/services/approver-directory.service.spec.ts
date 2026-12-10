import { ApproverDirectoryService } from './approver-directory.service';

function setup(me: object | null, rows: object[] = []) {
    const qb: Record<string, jest.Mock> = {};
    for (const name of ['leftJoin', 'select', 'where', 'andWhere', 'addSelect', 'setParameter', 'orderBy', 'addOrderBy', 'limit']) qb[name] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => rows);
    const repo = { findOne: jest.fn(async () => me), createQueryBuilder: jest.fn(() => qb) };
    return { service: new ApproverDirectoryService(repo as never), qb };
}

describe('ApproverDirectoryService', () => {
    it('returns nothing without a site (fail closed) and never queries', async () => {
        const { service, qb } = setup({ id: 'me', siteId: null });
        await expect(service.search('me')).resolves.toEqual([]);
        expect(qb.where).not.toHaveBeenCalled();
    });

    it('scopes by the requester site, excludes the requester and ranks their department first', async () => {
        const { service, qb } = setup({ id: 'me', siteId: 'site-a', departmentId: 'dep-1' }, [
            { id: 'u1', fullName: 'Budi', jobTitle: ' Kepala QC ', department: { name: 'QC' } },
        ]);
        await expect(service.search('me', 'bud')).resolves.toEqual([{ id: 'u1', fullName: 'Budi', jobTitle: 'Kepala QC', department: 'QC' }]);
        expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-a' });
        expect(qb.andWhere).toHaveBeenCalledWith('u.id != :actorId', { actorId: 'me' });
        expect(qb.setParameter).toHaveBeenCalledWith('departmentId', 'dep-1');
    });

    it('escapes LIKE wildcards in the search term', async () => {
        const { service, qb } = setup({ id: 'me', siteId: 'site-a' });
        await service.search('me', '50%_x');
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('ILIKE'), { term: '%50\%\_x%' });
    });
});

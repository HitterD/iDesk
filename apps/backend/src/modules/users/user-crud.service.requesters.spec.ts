import { UserCrudService } from './user-crud.service';

function build() {
    const qb: any = {};
    for (const m of ['leftJoin', 'select', 'where', 'andWhere', 'orderBy', 'take']) qb[m] = jest.fn().mockReturnValue(qb);
    qb.getMany = jest.fn().mockResolvedValue([]);
    const service = new UserCrudService({ createQueryBuilder: () => qb } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { qb, service };
}

describe('UserCrudService.searchRequesters', () => {
    it('only returns active users, searches name/email and caps limit', async () => {
        const { qb, service } = build();
        await service.searchRequesters({ q: ' Budi ', limit: 999, siteId: 's1', crossSite: false });
        expect(qb.where).toHaveBeenCalledWith('user.isActive = :active', { active: true });
        expect(qb.andWhere).toHaveBeenCalledWith('user.siteId = :siteId', { siteId: 's1' });
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('fullName ILIKE'), { term: '%Budi%' });
        expect(qb.take).toHaveBeenCalledWith(50);
    });

    it('fails closed for site-locked roles without a site', async () => {
        const { qb, service } = build();
        await expect(service.searchRequesters({ siteId: null, crossSite: false })).resolves.toEqual([]);
        expect(qb.getMany).not.toHaveBeenCalled();
    });
});

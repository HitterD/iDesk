import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import { ApproverDirectoryService } from './approver-directory.service';

function setup(me: object | null, rows: object[] = [], ctx?: object) {
    const qb: Record<string, jest.Mock> = {};
    for (const name of ['leftJoin', 'select', 'where', 'andWhere', 'addSelect', 'setParameter', 'orderBy', 'addOrderBy', 'limit']) qb[name] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => rows);
    const repo = { findOne: jest.fn(async () => me), createQueryBuilder: jest.fn(() => qb) };
    const reader = { load: jest.fn(async () => ctx) };
    return { service: new ApproverDirectoryService(repo as never, reader as never), qb, reader };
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
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('ILIKE'), { term: '%50\\%\\_x%' });
    });

    it('applies the name/job filter together with the site scope before the page limit, so a large site stays searchable', async () => {
        const { service, qb } = setup({ id: 'me', siteId: 'site-a' });
        await service.search('me', ' zaki ');
        const order = [...qb.andWhere.mock.invocationCallOrder, ...qb.limit.mock.invocationCallOrder];
        expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-a' });
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('ILIKE'), { term: '%zaki%' });
        expect(Math.max(...qb.andWhere.mock.invocationCallOrder)).toBeLessThan(Math.min(...qb.limit.mock.invocationCallOrder));
        expect(order.length).toBeGreaterThan(3);
        expect(qb.limit).toHaveBeenCalledWith(30);
    });

    it('a blank query adds no text filter (first page only) but keeps the site scope', async () => {
        const { service, qb } = setup({ id: 'me', siteId: 'site-a' });
        await service.search('me', '   ');
        expect(qb.andWhere).not.toHaveBeenCalledWith(expect.stringContaining('ILIKE'), expect.anything());
        expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-a' });
    });

    describe('searchForTicket (IT review)', () => {
        const ctx = { ticket: { siteId: 'site-a' }, requesterId: 'req-1' };
        const IT = { role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-a' };

        it('lists only the ticket site and excludes the requester', async () => {
            const { service, qb } = setup({ id: 'req-1', departmentId: 'dep-9' }, [], ctx);
            await service.searchForTicket(IT, 't-1');
            expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-a' });
            expect(qb.andWhere).toHaveBeenCalledWith('u.id != :actorId', { actorId: 'req-1' });
        });

        it('keeps the ticket site when IT types a search', async () => {
            const { service, qb } = setup({ id: 'req-1', departmentId: 'dep-9' }, [], ctx);
            await service.searchForTicket(IT, 't-1', 'sari');
            expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-a' });
            expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('ILIKE'), { term: '%sari%' });
        });

        it('refuses IT of another site before querying', async () => {
            const { service, qb } = setup(null, [], ctx);
            await expect(service.searchForTicket({ ...IT, siteId: 'site-b' }, 't-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(qb.where).not.toHaveBeenCalled();
        });

        it('returns nothing for a ticket without a site (fail closed)', async () => {
            const { service, qb } = setup(null, [], { ticket: { siteId: null }, requesterId: 'req-1' });
            await expect(service.searchForTicket({ role: UserRole.ADMIN, siteId: null }, 't-1')).resolves.toEqual([]);
            expect(qb.where).not.toHaveBeenCalled();
        });
    });
});

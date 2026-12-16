import { RequesterLookupService } from './requester-lookup.service';
import { UserRole } from './enums/user-role.enum';

function build() {
    const subQb: any = {};
    for (const m of ['select', 'from', 'where', 'andWhere']) {
        subQb[m] = jest.fn().mockReturnValue(subQb);
    }
    subQb.getQuery = jest.fn().mockReturnValue('(SELECT 1 FROM tickets ticket)');

    const qb: any = {};
    for (const m of ['leftJoin', 'select', 'where', 'andWhere', 'orderBy', 'take']) {
        qb[m] = jest.fn().mockReturnValue(qb);
    }
    qb.subQuery = jest.fn().mockReturnValue(subQb);
    qb.getMany = jest.fn().mockResolvedValue([]);

    const service = new RequesterLookupService({ createQueryBuilder: () => qb } as any);
    return { qb, subQb, service };
}

describe('RequesterLookupService.searchRequesters', () => {
    it('allows own-site users who raised a ticket or delegated IT-ticket requesters, searches name/email/department, and caps limit at 50', async () => {
        const { qb, subQb, service } = build();
        await service.searchRequesters({
            q: ' Finance ',
            limit: 999,
            role: UserRole.AGENT,
            siteId: 's1',
            crossSite: false,
        });
        expect(qb.where).toHaveBeenCalledWith('requester.isActive = :active', { active: true });
        expect(subQb.andWhere).toHaveBeenCalledWith('ticket.siteId = :ticketSiteId', { ticketSiteId: 's1' });
        expect(subQb.andWhere).toHaveBeenCalledWith('(ticket."handlingTeam" = :opsTeam OR ticket."handlingTeam" IS NULL)', { opsTeam: 'OPS_SUPPORT' });
        expect(qb.andWhere).toHaveBeenCalledWith(
            '((requester.siteId = :siteId AND EXISTS (SELECT 1 FROM tickets ticket)) OR EXISTS (SELECT 1 FROM tickets ticket))',
            { siteId: 's1' },
        );
        expect(qb.andWhere).toHaveBeenCalledWith(
            '(requester.fullName ILIKE :term OR requester.email ILIKE :term OR department.name ILIKE :term)',
            { term: '%Finance%' },
        );
        expect(qb.take).toHaveBeenCalledWith(50);
    });

    it('fails closed for site-locked roles without a site', async () => {
        const { qb, service } = build();
        await expect(
            service.searchRequesters({ role: UserRole.AGENT, siteId: null, crossSite: false }),
        ).resolves.toEqual([]);
        expect(qb.getMany).not.toHaveBeenCalled();
    });

    it('scopes dev roles on a dev queue to requesters of tickets matching both handlingTeam and type', async () => {
        const { qb, subQb, service } = build();
        await service.searchRequesters({
            q: 'krw',
            role: UserRole.AGENT_ORACLE,
            siteId: 'site-spj',
            crossSite: false,
            queue: 'oracle',
        });
        expect(qb.andWhere).not.toHaveBeenCalledWith('requester.siteId = :siteId', expect.anything());
        expect(subQb.where).toHaveBeenCalledWith('ticket.userId = "requester"."id"');
        expect(subQb.andWhere).toHaveBeenCalledWith('ticket.deletedAt IS NULL');
        expect(subQb.andWhere).toHaveBeenCalledWith('(ticket."handlingTeam" = :oracleTeam)', { oracleTeam: 'ORACLE_DEV' });
        expect(qb.andWhere).toHaveBeenCalledWith('EXISTS (SELECT 1 FROM tickets ticket)');
    });

    it('fails closed for dev roles without a queue or site instead of opening cross-site directory', async () => {
        const { qb, service } = build();
        await expect(
            service.searchRequesters({
                ids: ['u-krw'],
                role: UserRole.AGENT_WEB_DEV,
                siteId: null,
                crossSite: false,
            }),
        ).resolves.toEqual([]);
        expect(qb.getMany).not.toHaveBeenCalled();
    });

    it('keeps dev roles with a site but no queue on normal IT site scope', async () => {
        const { qb, subQb, service } = build();
        await service.searchRequesters({
            role: UserRole.AGENT_ORACLE,
            siteId: 'site-spj',
            crossSite: false,
        });
        expect(subQb.andWhere).toHaveBeenCalledWith('ticket.siteId = :ticketSiteId', { ticketSiteId: 'site-spj' });
        expect(qb.andWhere).toHaveBeenCalledWith(
            '((requester.siteId = :siteId AND EXISTS (SELECT 1 FROM tickets ticket)) OR EXISTS (SELECT 1 FROM tickets ticket))',
            { siteId: 'site-spj' },
        );
    });

    it('lists only people who raised a ticket on cross-site scope too', async () => {
        const { qb, subQb, service } = build();
        await service.searchRequesters({ role: UserRole.ADMIN, siteId: null, crossSite: true });
        expect(subQb.where).toHaveBeenCalledWith('ticket.userId = "requester"."id"');
        expect(subQb.andWhere).toHaveBeenCalledWith('ticket.deletedAt IS NULL');
        expect(qb.andWhere).toHaveBeenCalledWith('EXISTS (SELECT 1 FROM tickets ticket)');
    });
});

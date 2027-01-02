import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import { ApproverDirectoryService } from './approver-directory.service';

interface FakeUser {
    id: string;
    fullName: string;
    jobTitle: string;
    siteId: string | null;
    departmentId: string | null;
    isActive: boolean;
    department?: { name: string } | null;
    site?: { code: string; name?: string } | null;
}

/**
 * Simulates the generated TypeORM QueryBuilder SQL (specifically WHERE clauses, LIKE escaping,
 * Postgres regexp normalization, site/dept ordering, and LIMIT) against an in-memory user list
 * so every scenario from section 4.B of investigasi-ketentuan-2027.md is tested directly.
 */
function setupSqlSim(me: object | null, allUsers: FakeUser[], ctx?: object) {
    let whereSqls: string[] = [];
    const params: Record<string, unknown> = {};
    const orderBy: Array<{ expr: string; dir: 'ASC' | 'DESC' }> = [];
    let limitNum = Infinity;

    const addClause = (sql: string, p?: Record<string, unknown>) => {
        whereSqls.push(sql);
        if (p) Object.assign(params, p);
    };

    const qb: Record<string, jest.Mock> = {};
    for (const name of ['leftJoin', 'select', 'addSelect']) qb[name] = jest.fn(() => qb);
    qb.setParameter = jest.fn((k: string, v: unknown) => { params[k] = v; return qb; });
    qb.where = jest.fn((sql: string, p?: Record<string, unknown>) => { whereSqls = []; addClause(sql, p); return qb; });
    qb.andWhere = jest.fn((sql: string, p?: Record<string, unknown>) => { addClause(sql, p); return qb; });
    qb.orderBy = jest.fn((expr: string, dir: 'ASC' | 'DESC' = 'ASC') => { orderBy.length = 0; orderBy.push({ expr, dir }); return qb; });
    qb.addOrderBy = jest.fn((expr: string, dir: 'ASC' | 'DESC' = 'ASC') => { orderBy.push({ expr, dir }); return qb; });
    qb.limit = jest.fn((n: number) => { limitNum = n; return qb; });

    const likeToRegex = (pattern: string) => {
        let re = '^';
        for (let i = 0; i < pattern.length; i++) {
            const ch = pattern[i];
            if (ch === '\\' && i + 1 < pattern.length) {
                re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            } else if (ch === '%') {
                re += '.*';
            } else if (ch === '_') {
                re += '.';
            } else {
                re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            }
        }
        return new RegExp(re + '$', 'i');
    };

    const haystackOf = (u: FakeUser) => {
        const joined = [u.fullName, u.jobTitle, u.department?.name].filter(Boolean).join(' ').toLowerCase();
        return ` ${joined.replace(/[.,;:()"']+/g, '').replace(/[-/\s]+/g, ' ')} `;
    };

    const matchesSql = (u: FakeUser, sql: string): boolean => {
        if (sql === 'u."isActive" = true') return u.isActive === true;
        if (sql === 'u."siteId" = :siteId') return u.siteId === params.siteId;
        if (sql === 'u.id != :actorId') return u.id !== params.actorId;
        if (sql.includes('ILIKE')) {
            const keyMatches = [...sql.matchAll(/:([a-zA-Z0-9_]+)/g)].map((m) => m[1]);
            const hay = haystackOf(u);
            return keyMatches.some((k) => likeToRegex(String(params[k] ?? '')).test(hay));
        }
        return true;
    };

    const rankOf = (u: FakeUser, expr: string): number | string => {
        if (expr === 'site_rank') return u.siteId === params.siteId ? 0 : 1;
        if (expr === 'dept_rank') {
            if (params.siteId) return u.siteId === params.siteId && u.departmentId === params.departmentId ? 0 : 1;
            return u.departmentId === params.departmentId ? 0 : 1;
        }
        return u.fullName.toLowerCase();
    };

    qb.getMany = jest.fn(async () => {
        const filtered = allUsers.filter((u) => whereSqls.every((sql) => matchesSql(u, sql)));
        filtered.sort((a, b) => {
            for (const o of orderBy) {
                const av = rankOf(a, o.expr);
                const bv = rankOf(b, o.expr);
                if (av < bv) return o.dir === 'ASC' ? -1 : 1;
                if (av > bv) return o.dir === 'ASC' ? 1 : -1;
            }
            return 0;
        });
        return filtered.slice(0, limitNum);
    });

    const repo = { findOne: jest.fn(async () => me), createQueryBuilder: jest.fn(() => qb) };
    const reader = { load: jest.fn(async () => ctx) };
    return { service: new ApproverDirectoryService(repo as never, reader as never), qb, params, whereSqls };
}

function setup(me: object | null, rows: object[] = [], ctx?: object) {
    const qb: Record<string, jest.Mock> = {};
    for (const name of ['leftJoin', 'select', 'where', 'andWhere', 'addSelect', 'setParameter', 'orderBy', 'addOrderBy', 'limit']) qb[name] = jest.fn(() => qb);
    qb.getMany = jest.fn(async () => rows);
    const repo = { findOne: jest.fn(async () => me), createQueryBuilder: jest.fn(() => qb) };
    const reader = { load: jest.fn(async () => ctx) };
    return { service: new ApproverDirectoryService(repo as never, reader as never), qb, reader };
}

const makeDirectory = (): FakeUser[] => {
    const staff: FakeUser[] = Array.from({ length: 32 }, (_, i) => ({
        id: `staff-${i + 1}`,
        fullName: `Staff Produksi ${String(i + 1).padStart(2, '0')}`,
        jobTitle: 'Operator',
        siteId: 'site-krw',
        departmentId: 'dep-prod',
        isActive: true,
        department: { name: 'PRODUKSI' },
        site: { code: 'KRW', name: 'Karawang' },
    }));
    return [
        ...staff,
        { id: 'me', fullName: 'Pemohon KRW', jobTitle: 'Staff', siteId: 'site-krw', departmentId: 'dep-prod', isActive: true, department: { name: 'PRODUKSI' }, site: { code: 'KRW' } },
        { id: 'u-budi', fullName: 'Budi Santoso, S.T.', jobTitle: 'Supervisor', siteId: 'site-krw', departmentId: 'dep-qc', isActive: true, department: { name: 'QC' }, site: { code: 'KRW' } },
        { id: 'u-andi', fullName: 'Dr. Ir. Andi Pratama, M.T.', jobTitle: 'Head', siteId: 'site-krw', departmentId: 'dep-ict', isActive: true, department: { name: 'ICT' }, site: { code: 'KRW' } },
        { id: 'u-arif', fullName: 'Muhammad Arif Rahman', jobTitle: 'Analyst', siteId: 'site-krw', departmentId: 'dep-fin', isActive: true, department: { name: 'FINANCE' }, site: { code: 'KRW' } },
        { id: 'u-fajar', fullName: 'Mochammad Fajar', jobTitle: 'Lead', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
        { id: 'u-eko', fullName: 'Eko  Prasetyo', jobTitle: 'Staff', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
        { id: 'u-kadiv-long', fullName: 'Rina Wijaya', jobTitle: 'Kepala Divisi Operasional', siteId: 'site-krw', departmentId: 'dep-ops', isActive: true, department: { name: 'OPERASIONAL' }, site: { code: 'KRW' } },
        { id: 'u-kadiv-short', fullName: 'Hendra Gunawan', jobTitle: 'Kadiv ICT', siteId: 'site-krw', departmentId: 'dep-ict', isActive: true, department: { name: 'ICT' }, site: { code: 'KRW' } },
        { id: 'u-kadiv-en', fullName: 'Tono Saputra', jobTitle: 'Division Head Logistics', siteId: 'site-krw', departmentId: 'dep-sc', isActive: true, department: { name: 'SUPPLY CHAIN' }, site: { code: 'KRW' } },
        { id: 'u-kadep-long', fullName: 'Dewi Kartika', jobTitle: 'Kepala Departemen Produksi', siteId: 'site-krw', departmentId: 'dep-prod', isActive: true, department: { name: 'PRODUKSI' }, site: { code: 'KRW' } },
        { id: 'u-kadep-short', fullName: 'Agus Salim', jobTitle: 'Kadep Finance', siteId: 'site-krw', departmentId: 'dep-fin', isActive: true, department: { name: 'FINANCE' }, site: { code: 'KRW' } },
        { id: 'u-kadep-en', fullName: 'Siti Aminah', jobTitle: 'Dept. Head Warehouse', siteId: 'site-krw', departmentId: 'dep-sc', isActive: true, department: { name: 'SUPPLY CHAIN' }, site: { code: 'KRW' } },
        { id: 'u-kadep-en2', fullName: 'Bagus Setiawan', jobTitle: 'Department Head GA', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
        { id: 'u-gm-long', fullName: 'Yohanes Kusuma', jobTitle: 'General Manager Plant', siteId: 'site-krw', departmentId: 'dep-mgm', isActive: true, department: { name: 'MANAGEMENT' }, site: { code: 'KRW' } },
        { id: 'u-gm-short', fullName: 'Willy Hartono', jobTitle: 'GM ICT', siteId: 'site-jtb', departmentId: 'dep-ict', isActive: true, department: { name: 'ICT' }, site: { code: 'JTB' } },
        { id: 'u-sigmund', fullName: 'Sigmund Freud', jobTitle: 'Segment Analyst', siteId: 'site-krw', departmentId: 'dep-fin', isActive: true, department: { name: 'FINANCE' }, site: { code: 'KRW' } },
        { id: 'u-notitle', fullName: 'Joko Susilo', jobTitle: '', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
        { id: 'u-inactive', fullName: 'Nonaktif Kadiv', jobTitle: 'Kepala Divisi Nonaktif', siteId: 'site-krw', departmentId: 'dep-ops', isActive: false, department: { name: 'OPERASIONAL' }, site: { code: 'KRW' } },
        { id: 'u-pct', fullName: 'Diskon 50%_x User', jobTitle: 'Staff', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
        { id: 'u-slash', fullName: 'Path a\\b User', jobTitle: 'Staff', siteId: 'site-krw', departmentId: 'dep-ga', isActive: true, department: { name: 'GA' }, site: { code: 'KRW' } },
    ];
};

describe('ApproverDirectoryService', () => {
    it('searches across all sites when the requester has no siteId instead of returning empty', async () => {
        const { service, qb } = setupSqlSim({ id: 'me', siteId: null, departmentId: null }, makeDirectory());
        const res = await service.search('me', 'GM');
        expect(res.items.map((x) => x.id)).toEqual(expect.arrayContaining(['u-gm-long', 'u-gm-short']));
        expect(qb.andWhere).not.toHaveBeenCalledWith('u."siteId" = :siteId', expect.anything());
    });

    it('searches across all sites, ranks requester site first, then requester department within that site, then fullName', async () => {
        const users: FakeUser[] = [
            { id: 'other-site-a', fullName: 'Adam', jobTitle: 'GM', siteId: 'site-jtb', departmentId: 'dep-prod', isActive: true, department: { name: 'PRODUKSI' }, site: { code: 'JTB' } },
            { id: 'same-site-other-dept', fullName: 'Andi', jobTitle: 'GM', siteId: 'site-krw', departmentId: 'dep-fin', isActive: true, department: { name: 'FINANCE' }, site: { code: 'KRW' } },
            { id: 'same-site-same-dept', fullName: 'Zaki', jobTitle: 'GM', siteId: 'site-krw', departmentId: 'dep-prod', isActive: true, department: { name: 'PRODUKSI' }, site: { code: 'KRW' } },
        ];
        const { service } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, users);
        const res = await service.search('me', 'GM');
        expect(res.items.map((x) => ({ id: x.id, department: x.department, site: x.site }))).toEqual([
            { id: 'same-site-same-dept', department: 'PRODUKSI', site: 'KRW' },
            { id: 'same-site-other-dept', department: 'FINANCE', site: 'KRW' },
            { id: 'other-site-a', department: 'PRODUKSI', site: 'JTB' },
        ]);
        expect(res.truncated).toBe(false);
    });

    it('includes department and site, trims jobTitle, excludes actor, and flags truncated results when more than 30 match', async () => {
        const { service, qb } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, makeDirectory());
        const emptyRes = await service.search('me', '');
        expect(emptyRes.items).toHaveLength(30);
        expect(emptyRes.truncated).toBe(true);
        expect(emptyRes.items.find((x) => x.id === 'me')).toBeUndefined();
        expect(qb.limit).toHaveBeenCalledWith(31);

        const staffRes = await service.search('me', 'Staff');
        expect(staffRes.items).toHaveLength(30);
        expect(staffRes.truncated).toBe(true);
    });

    it.each([
        ['reversed word order', 'Santoso Budi', 'u-budi'],
        ['name plus degree without punctuation', 'Andi Pratama MT', 'u-andi'],
        ['skipped middle name', 'Muhammad Rahman', 'u-arif'],
        ['consecutive partial name', 'Arif Rahman', 'u-arif'],
        ['degree abbreviation and first name', 'Dr Andi', 'u-andi'],
        ['spelling variant Muhammad -> Mochammad', 'Muhammad Fajar', 'u-fajar'],
        ['spelling variant Mohammad -> Mochammad', 'Mohammad Fajar', 'u-fajar'],
        ['spelling variant Muhamad -> Mochammad', 'Muhamad Fajar', 'u-fajar'],
        ['spelling variant Mohamad -> Mochammad', 'Mohamad Fajar', 'u-fajar'],
        ['spelling variant Mochammad -> Muhammad', 'Mochammad Rahman', 'u-arif'],
        ['single space query vs double space name', 'Eko Prasetyo', 'u-eko'],
        ['double space query vs single space name', 'Muhammad  Arif  Rahman', 'u-arif'],
        ['department name search', 'SUPPLY CHAIN', 'u-kadep-en'],
        ['cross-site GM from site-jtb searched from site-krw', 'Willy Hartono', 'u-gm-short'],
    ])('finds target for %s (%s)', async (_label, query, expectedId) => {
        const { service } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, makeDirectory());
        const res = await service.search('me', query);
        expect(res.items.map((x) => x.id)).toContain(expectedId);
    });

    it.each([
        ['Kadiv -> Kepala Divisi / Kadiv / Division Head', 'Kadiv', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['Kepala Divisi -> Kadiv / Kepala Divisi / Division Head', 'Kepala Divisi', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['Division Head -> Kadiv / Kepala Divisi / Division Head', 'Division Head', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['Div Head -> Kadiv / Kepala Divisi / Division Head', 'Div Head', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['Kadep -> Kepala Departemen / Kadep / Dept Head / Department Head', 'Kadep', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['Kepala Departemen -> all Kadep variants', 'Kepala Departemen', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['Department Head -> all Kadep variants', 'Department Head', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['Dept Head -> all Kadep variants', 'Dept Head', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['Dept. Head Produksi (alias + dept)', 'Dept. Head Produksi', ['u-kadep-long']],
        ['GM -> General Manager & GM', 'GM', ['u-gm-long', 'u-gm-short']],
        ['General Manager -> General Manager & GM', 'General Manager', ['u-gm-long', 'u-gm-short']],
        ['reversed alias head dept -> all Kadep variants', 'head dept', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['reversed alias head department -> all Kadep variants', 'head department', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['reversed alias head of dept -> all Kadep variants', 'head of dept', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['reversed alias departemen kepala -> all Kadep variants', 'departemen kepala', ['u-kadep-long', 'u-kadep-short', 'u-kadep-en', 'u-kadep-en2']],
        ['reversed alias head div -> all Kadiv variants', 'head div', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['reversed alias head division -> all Kadiv variants', 'head division', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['reversed alias head of division -> all Kadiv variants', 'head of division', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['reversed alias divisi kepala -> all Kadiv variants', 'divisi kepala', ['u-kadiv-long', 'u-kadiv-short', 'u-kadiv-en']],
        ['reversed alias manager general -> GM variants', 'manager general', ['u-gm-long', 'u-gm-short']],
    ])('resolves bidirectional job title aliases for %s', async (_label, query, expectedIds) => {
        const { service } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, makeDirectory());
        const res = await service.search('me', query);
        const ids = res.items.map((x) => x.id);
        expect(ids).toEqual(expect.arrayContaining(expectedIds));
        expect(ids).not.toContain('u-inactive');
        expect(ids).not.toContain('u-notitle');
        if (query === 'GM' || query === 'General Manager') {
            expect(ids).not.toContain('u-sigmund');
        }
    });

    it('never returns inactive users and excludes users with blank jobTitle when searching by title', async () => {
        const { service } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, makeDirectory());
        const res = await service.search('me', 'Kadiv');
        expect(res.items.map((x) => x.id)).not.toContain('u-inactive');
        expect(res.items.map((x) => x.id)).not.toContain('u-notitle');
    });

    it('escapes LIKE wildcards (%, _, backslash) safely', async () => {
        const { service } = setupSqlSim({ id: 'me', siteId: 'site-krw', departmentId: 'dep-prod' }, makeDirectory());
        const pctOnly = await service.search('me', '%');
        expect(pctOnly.items.map((x) => x.id)).toEqual(['u-pct']);

        const combo = await service.search('me', '50%_x');
        expect(combo.items.map((x) => x.id)).toEqual(['u-pct']);

        const slash = await service.search('me', 'a\\b');
        expect(slash.items.map((x) => x.id)).toEqual(['u-slash']);
    });

    it('applies text filters before the page limit and keeps site-rank and dept-rank ordering parameters', async () => {
        const { service, qb } = setup({ id: 'me', siteId: 'site-a', departmentId: 'dep-1' }, [
            { id: 'u1', fullName: 'Budi', jobTitle: ' Kepala QC ', department: { name: 'QC' }, site: { code: 'SPJ' } },
        ]);
        const res = await service.search('me', 'bud');
        expect(res).toEqual({
            items: [{ id: 'u1', fullName: 'Budi', jobTitle: 'Kepala QC', department: 'QC', site: 'SPJ' }],
            truncated: false,
        });
        expect(qb.andWhere).toHaveBeenCalledWith('u.id != :actorId', { actorId: 'me' });
        expect(qb.andWhere).not.toHaveBeenCalledWith('u."siteId" = :siteId', expect.anything());
        expect(qb.setParameter).toHaveBeenCalledWith('siteId', 'site-a');
        expect(qb.setParameter).toHaveBeenCalledWith('departmentId', 'dep-1');
        expect(Math.max(...qb.andWhere.mock.invocationCallOrder)).toBeLessThan(Math.min(...qb.limit.mock.invocationCallOrder));
        expect(qb.limit).toHaveBeenCalledWith(31);
    });

    describe('searchForTicket (IT review)', () => {
        const eformCtx = { kind: 'EFORM', ticket: { siteId: 'site-krw' }, requesterId: 'me' };
        const hwCtx = { kind: 'HARDWARE', ticket: { siteId: 'site-krw' }, requesterId: 'me' };
        const IT = { role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-krw' };

        it('for EFORM tickets searches all sites, puts the ticket site first, and excludes the requester', async () => {
            const { service, qb } = setupSqlSim({ id: 'me', departmentId: 'dep-prod' }, makeDirectory(), eformCtx);
            const res = await service.searchForTicket(IT, 't-1', 'GM');
            expect(res.items.map((x) => x.id)).toEqual(['u-gm-long', 'u-gm-short']);
            expect(qb.andWhere).not.toHaveBeenCalledWith('u."siteId" = :siteId', expect.anything());
        });

        it('for EFORM tickets without a siteId still searches across all sites', async () => {
            const { service } = setupSqlSim({ id: 'me', departmentId: 'dep-prod' }, makeDirectory(), { kind: 'EFORM', ticket: { siteId: null }, requesterId: 'me' });
            const res = await service.searchForTicket({ role: UserRole.ADMIN, siteId: null }, 't-1', 'GM');
            expect(res.items.map((x) => x.id)).toEqual(expect.arrayContaining(['u-gm-long', 'u-gm-short']));
        });

        it('for HARDWARE tickets keeps the strict ticket-site scope and fails closed without a siteId', async () => {
            const { service, qb } = setupSqlSim({ id: 'me', departmentId: 'dep-prod' }, makeDirectory(), hwCtx);
            const res = await service.searchForTicket(IT, 't-1', 'GM');
            expect(res.items.map((x) => x.id)).toEqual(['u-gm-long']);
            expect(qb.andWhere).toHaveBeenCalledWith('u."siteId" = :siteId', { siteId: 'site-krw' });

            const noSite = setupSqlSim(null, makeDirectory(), { kind: 'HARDWARE', ticket: { siteId: null }, requesterId: 'me' });
            await expect(noSite.service.searchForTicket({ role: UserRole.ADMIN, siteId: null }, 't-1', 'GM')).resolves.toEqual({ items: [], truncated: false });
            expect(noSite.qb.where).not.toHaveBeenCalled();
        });

        it('refuses IT of another site before querying', async () => {
            const { service, qb } = setup(null, [], eformCtx);
            await expect(service.searchForTicket({ ...IT, siteId: 'site-jtb' }, 't-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(qb.where).not.toHaveBeenCalled();
        });
    });

    describe('searchForRequester (delegated E-Form)', () => {
        const TARGET_ID = '22222222-3333-4444-8555-666666666666';
        const CREATOR_ID = '11111111-2222-4333-8444-555555555555';

        it.each([
            UserRole.USER, UserRole.AGENT, UserRole.AGENT_ADMIN, UserRole.AGENT_ORACLE, UserRole.AGENT_MOBILE_DEV, UserRole.MANAGER,
        ])('refuses %s with ForbiddenException when requesterId differs from actor.userId', async (role) => {
            const { service, qb } = setup({ id: TARGET_ID, siteId: 'site-jtb', departmentId: 'dep-it' }, []);
            await expect(service.searchForRequester({ userId: CREATOR_ID, role }, 'gm', TARGET_ID)).rejects.toBeInstanceOf(ForbiddenException);
            expect(qb.where).not.toHaveBeenCalled();
        });

        it('ranks by the target requester site/dept and excludes the target requester for ADMIN and OPS Support', async () => {
            const users = makeDirectory().concat({
                id: TARGET_ID, fullName: 'Target User', jobTitle: 'Staff', siteId: 'site-jtb', departmentId: 'dep-it',
                isActive: true, department: { name: 'ICT' }, site: { code: 'JTB' },
            });
            for (const role of [UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT]) {
                const { service, params } = setupSqlSim({ id: TARGET_ID, isActive: true, siteId: 'site-jtb', departmentId: 'dep-it' }, users);
                const res = await service.searchForRequester({ userId: CREATOR_ID, role }, 'GM', TARGET_ID);
                expect(params.actorId).toBe(TARGET_ID);
                expect(params.siteId).toBe('site-jtb');
                expect(params.departmentId).toBe('dep-it');
                expect(res.items.map((x) => x.id)).toEqual(['u-gm-short', 'u-gm-long']);
            }
        });
    });
});

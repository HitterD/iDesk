import { DataSource } from 'typeorm';
import { PermissionPreset } from '../../permissions/entities/permission-preset.entity';
import { Department } from '../../users/entities/department.entity';
import { Site } from '../../sites/entities/site.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { ApproverDirectoryService } from './approver-directory.service';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const S_KRW = '10000000-0000-4000-8000-000000000001';
const S_JTB = '10000000-0000-4000-8000-000000000002';
const D_PROD = '20000000-0000-4000-8000-000000000001';
const D_FIN = '20000000-0000-4000-8000-000000000002';
const D_SC = '20000000-0000-4000-8000-000000000003';
const D_ICT = '20000000-0000-4000-8000-000000000004';
const D_OPS = '20000000-0000-4000-8000-000000000005';

const U_ME = '30000000-0000-4000-8000-000000000001';
const U_NOSITE = '30000000-0000-4000-8000-000000000002';
const U_BUDI = '30000000-0000-4000-8000-000000000003';
const U_ANDI = '30000000-0000-4000-8000-000000000004';
const U_ARIF = '30000000-0000-4000-8000-000000000005';
const U_FAJAR = '30000000-0000-4000-8000-000000000006';
const U_KADEP_LONG = '30000000-0000-4000-8000-000000000007';
const U_KADEP_EN = '30000000-0000-4000-8000-000000000008';
const U_KADIV_LONG = '30000000-0000-4000-8000-000000000009';
const U_KADIV_SHORT = '30000000-0000-4000-8000-000000000010';
const U_GM_SAME_DEPT = '30000000-0000-4000-8000-000000000011';
const U_GM_OTHER_DEPT = '30000000-0000-4000-8000-000000000012';
const U_GM_OTHER_SITE = '30000000-0000-4000-8000-000000000013';
const U_SIGMUND = '30000000-0000-4000-8000-000000000014';
const U_INACTIVE = '30000000-0000-4000-8000-000000000015';
const U_WILDCARD = '30000000-0000-4000-8000-000000000016';

const staffId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Runs real ApproverDirectoryService TypeORM QueryBuilder SQL on Postgres using an isolated schema
 * that is dropped in afterAll. Covers cross-site, site_rank/dept_rank, NULL siteId, multi-token,
 * normal & reversed aliases, Muhammad/Mochammad variants, inactive filtering, wildcards, and truncation.
 */
maybeDescribe('ApproverDirectoryService (SQL integration, real Postgres)', () => {
    const schema = `approver_dir_it_${process.pid}`;
    let ds: DataSource;
    let service: ApproverDirectoryService;
    let flowCtx: { kind: 'EFORM' | 'HARDWARE'; ticket: { siteId: string | null }; requesterId: string };

    beforeAll(async () => {
        ds = new DataSource({
            type: 'postgres',
            url: process.env.TEST_DATABASE_URL,
            schema,
            entities: [User, Department, Site, PermissionPreset],
            synchronize: false,
        });
        await ds.initialize();
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.query(`SET search_path TO "${schema}"`);
        await ds.query(`CREATE TABLE "${schema}"."sites" ("id" uuid PRIMARY KEY, "code" varchar(32) NOT NULL, "name" varchar(120) NOT NULL)`);
        await ds.query(`CREATE TABLE "${schema}"."departments" ("id" uuid PRIMARY KEY, "name" varchar(120) NOT NULL)`);
        await ds.query(`CREATE TABLE "${schema}"."users" (
            "id" uuid PRIMARY KEY,
            "fullName" varchar(200) NOT NULL,
            "jobTitle" varchar(200),
            "siteId" uuid REFERENCES "${schema}"."sites"("id"),
            "departmentId" uuid REFERENCES "${schema}"."departments"("id"),
            "isActive" boolean NOT NULL DEFAULT true
        )`);

        await ds.query(`INSERT INTO "${schema}"."sites" ("id", "code", "name") VALUES ($1, 'KRW', 'Karawang'), ($2, 'JTB', 'Jatibarang')`, [S_KRW, S_JTB]);
        await ds.query(`INSERT INTO "${schema}"."departments" ("id", "name") VALUES
            ($1, 'PRODUKSI'), ($2, 'FINANCE'), ($3, 'SUPPLY CHAIN'), ($4, 'ICT'), ($5, 'OPERASIONAL')`,
            [D_PROD, D_FIN, D_SC, D_ICT, D_OPS]);

        const rows: Array<[string, string, string, string | null, string | null, boolean]> = [
            [U_ME, 'Pemohon KRW', 'Staff', S_KRW, D_PROD, true],
            [U_NOSITE, 'Pemohon Tanpa Site', 'Staff', null, null, true],
            [U_BUDI, 'Budi Santoso, S.T.', 'Supervisor', S_KRW, D_FIN, true],
            [U_ANDI, 'Dr. Ir. Andi Pratama, M.T.', 'Specialist', S_KRW, D_ICT, true],
            [U_ARIF, 'Muhammad Arif Rahman', 'Analyst', S_KRW, D_FIN, true],
            [U_FAJAR, 'Mochammad Fajar', 'Lead', S_KRW, D_SC, true],
            [U_KADEP_LONG, 'Dewi Kartika', 'Kepala Departemen Produksi', S_KRW, D_PROD, true],
            [U_KADEP_EN, 'Siti Aminah', 'Dept. Head Warehouse', S_KRW, D_SC, true],
            [U_KADIV_LONG, 'Rina Wijaya', 'Kepala Divisi Operasional', S_KRW, D_OPS, true],
            [U_KADIV_SHORT, 'Hendra Gunawan', 'Kadiv ICT', S_JTB, D_ICT, true],
            [U_GM_SAME_DEPT, 'Zaki GM', 'GM Produksi', S_KRW, D_PROD, true],
            [U_GM_OTHER_DEPT, 'Andi GM', 'General Manager Finance', S_KRW, D_FIN, true],
            [U_GM_OTHER_SITE, 'Adam GM', 'GM ICT', S_JTB, D_PROD, true],
            [U_SIGMUND, 'Sigmund Freud', 'Segment Analyst', S_KRW, D_FIN, true],
            [U_INACTIVE, 'Nonaktif Kadiv', 'Kepala Divisi Nonaktif', S_KRW, D_OPS, false],
            [U_WILDCARD, 'Diskon 50%_x a\\b User', 'Staff', S_KRW, D_FIN, true],
        ];
        for (let i = 1; i <= 32; i++) {
            rows.push([staffId(i), `Staff Produksi ${String(i).padStart(2, '0')}`, 'Operator', S_KRW, D_PROD, true]);
        }
        for (const row of rows) {
            await ds.query(
                `INSERT INTO "${schema}"."users" ("id", "fullName", "jobTitle", "siteId", "departmentId", "isActive") VALUES ($1, $2, $3, $4, $5, $6)`,
                row,
            );
        }

        flowCtx = { kind: 'EFORM', ticket: { siteId: S_KRW }, requesterId: U_ME };
        service = new ApproverDirectoryService(ds.getRepository(User), { load: async () => flowCtx } as never);
    });

    afterAll(async () => {
        if (ds?.isInitialized) {
            await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
            await ds.destroy();
        }
    });

    it('ranks same-site same-dept before same-site other-dept before other-site for GM across sites', async () => {
        const res = await service.search(U_ME, 'GM');
        expect(res.items.map((x) => x.id)).toEqual([U_GM_SAME_DEPT, U_GM_OTHER_DEPT, U_GM_OTHER_SITE]);
        expect(res.items.map((x) => x.site)).toEqual(['KRW', 'KRW', 'JTB']);
        expect(res.items).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: U_SIGMUND })]));
        expect(res.truncated).toBe(false);
    });

    it('still searches all sites when requester has NULL siteId and handles E-Form vs Hardware ticket siteId', async () => {
        const noSite = await service.search(U_NOSITE, 'GM');
        expect(noSite.items.map((x) => x.id)).toEqual(expect.arrayContaining([U_GM_SAME_DEPT, U_GM_OTHER_DEPT, U_GM_OTHER_SITE]));

        flowCtx = { kind: 'EFORM', ticket: { siteId: null }, requesterId: U_ME };
        const eformNull = await service.searchForTicket({ role: UserRole.ADMIN, siteId: null }, 't-1', 'GM');
        expect(eformNull.items.map((x) => x.id)).toEqual(expect.arrayContaining([U_GM_SAME_DEPT, U_GM_OTHER_SITE]));

        flowCtx = { kind: 'HARDWARE', ticket: { siteId: S_KRW }, requesterId: U_ME };
        const hwSite = await service.searchForTicket({ role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: S_KRW }, 't-1', 'GM');
        expect(hwSite.items.map((x) => x.id)).toEqual([U_GM_SAME_DEPT, U_GM_OTHER_DEPT]);

        flowCtx = { kind: 'HARDWARE', ticket: { siteId: null }, requesterId: U_ME };
        await expect(service.searchForTicket({ role: UserRole.ADMIN, siteId: null }, 't-1', 'GM'))
            .resolves.toEqual({ items: [], truncated: false });
    });

    it('handles multi-token reversed order, punctuation, Muhammad/Mochammad spelling, and department search', async () => {
        expect((await service.search(U_ME, 'Santoso Budi')).items.map((x) => x.id)).toContain(U_BUDI);
        expect((await service.search(U_ME, 'Andi Pratama MT')).items.map((x) => x.id)).toContain(U_ANDI);
        expect((await service.search(U_ME, 'Muhammad  Rahman')).items.map((x) => x.id)).toContain(U_ARIF);
        expect((await service.search(U_ME, 'Muhammad Fajar')).items.map((x) => x.id)).toContain(U_FAJAR);
        expect((await service.search(U_ME, 'Mochammad Rahman')).items.map((x) => x.id)).toContain(U_ARIF);
        expect((await service.search(U_ME, 'SUPPLY CHAIN')).items.map((x) => x.id)).toEqual(expect.arrayContaining([U_FAJAR, U_KADEP_EN]));
    });

    it.each([
        ['Kadep', [U_KADEP_LONG, U_KADEP_EN]],
        ['head dept', [U_KADEP_LONG, U_KADEP_EN]],
        ['head department', [U_KADEP_LONG, U_KADEP_EN]],
        ['head of dept', [U_KADEP_LONG, U_KADEP_EN]],
        ['departemen kepala', [U_KADEP_LONG, U_KADEP_EN]],
        ['Kadiv', [U_KADIV_LONG, U_KADIV_SHORT]],
        ['head div', [U_KADIV_LONG, U_KADIV_SHORT]],
        ['head division', [U_KADIV_LONG, U_KADIV_SHORT]],
        ['divisi kepala', [U_KADIV_LONG, U_KADIV_SHORT]],
        ['manager general', [U_GM_SAME_DEPT, U_GM_OTHER_DEPT, U_GM_OTHER_SITE]],
    ])('resolves alias "%s" in Postgres SQL and excludes inactive users', async (query, expectedIds) => {
        const res = await service.search(U_ME, query);
        expect(res.items.map((x) => x.id)).toEqual(expect.arrayContaining(expectedIds));
        expect(res.items.map((x) => x.id)).not.toContain(U_INACTIVE);
    });

    it('escapes LIKE wildcards safely and reports truncated accurately', async () => {
        expect((await service.search(U_ME, '%')).items.map((x) => x.id)).toEqual([U_WILDCARD]);
        expect((await service.search(U_ME, '50%_x')).items.map((x) => x.id)).toEqual([U_WILDCARD]);
        expect((await service.search(U_ME, 'a\\b')).items.map((x) => x.id)).toEqual([U_WILDCARD]);

        const all = await service.search(U_ME, '');
        expect(all.items).toHaveLength(30);
        expect(all.truncated).toBe(true);
        expect(all.items.find((x) => x.id === U_ME)).toBeUndefined();
    });
});

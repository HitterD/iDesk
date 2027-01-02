import { DataSource } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { isolatedPostgres } from '../../../test/isolated-postgres';
import { PermissionPreset } from '../permissions/entities/permission-preset.entity';
import { Site } from '../sites/entities/site.entity';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import { UserCrudService } from './user-crud.service';
import { UserImportService } from './user-import.service';
import type { UserSegment } from './user-list-filter.util';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/** The segment conditions, the counts and the sort on a real Postgres: mocked query builders accept any SQL. */
maybeDescribe('User list segments, sort and export (integration, real Postgres)', () => {
    const database = isolatedPostgres('test_user_list');
    let ds: DataSource;
    let crud: UserCrudService;
    let importer: UserImportService;

    beforeAll(async () => {
        ds = await new DataSource(database.options).initialize();
        await database.create(ds);
        const nothing = {} as never;
        crud = new UserCrudService(ds.getRepository(User), nothing, nothing, nothing, nothing, nothing, nothing);
        importer = new UserImportService(ds.getRepository(User), nothing, nothing, nothing);

        const site = await ds.getRepository(Site).save({ code: 'AAA', name: 'Contoh A' });
        const presets = ds.getRepository(PermissionPreset);
        const [user, agent, adminHc] = await presets.save([
            { name: 'User', targetRole: 'USER' as const },
            { name: 'Agent Oracle', targetRole: 'AGENT' as const },
            { name: 'Admin HC', targetRole: 'MANAGER' as const },
        ]);
        const person = (fullName: string, role: UserRole, over: Partial<User>) =>
            ({ fullName, email: `${fullName.replace(/\W/g, '')}@x.test`, role, isActive: true, ...over }) as User;
        await ds.getRepository(User).save([
            person('Ani', UserRole.USER, { appliedPresetId: user.id, lastActiveAt: daysAgo(1), siteId: site.id }),
            person('Budi "B"', UserRole.USER, { appliedPresetId: agent.id, lastActiveAt: daysAgo(120) }),
            person('Cici', UserRole.AGENT_ORACLE, { appliedPresetId: agent.id, lastActiveAt: undefined }),
            person('Dedi', UserRole.HC_ADMIN, { appliedPresetId: adminHc.id, lastActiveAt: daysAgo(5) }),
            person('Euis', UserRole.MANAGER, { appliedPresetId: adminHc.id, lastActiveAt: daysAgo(100), siteId: site.id }),
            person('Fajar', UserRole.ADMIN, { appliedPresetId: null, lastActiveAt: daysAgo(0) }),
            person('Gita', UserRole.USER, { appliedPresetId: agent.id, lastActiveAt: daysAgo(400), isActive: false }),
        ]);
    });

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        await database.drop(ds);
        await ds.destroy();
    });

    const names = async (options: Parameters<UserCrudService['findAll']>[0]) =>
        (await crud.findAll(options)).data.map((u) => u.fullName);

    it.each<[UserSegment, string[]]>([
        ['staff', ['Cici', 'Dedi', 'Euis', 'Fajar']],
        ['preset-mismatch', ['Budi "B"', 'Euis']],
        ['never-logged-in', ['Cici']],
        ['stale-login', ['Budi "B"', 'Euis']],
    ])('lists the %s accounts', async (segment, expected) => {
        await expect(names({ segment, status: 'active' })).resolves.toEqual(expected);
    });

    it('counts the same accounts the segments list, within the search and site', async () => {
        const { meta } = await crud.findAll({ withSegmentCounts: true, segment: 'staff', status: 'inactive' });
        expect(meta.segmentCounts).toEqual({ active: 6, inactive: 1, staff: 4, 'preset-mismatch': 2, 'never-logged-in': 1, 'stale-login': 2 });
        const inSite = await crud.findAll({ withSegmentCounts: true, siteCode: 'AAA' });
        expect(inSite.meta.segmentCounts).toEqual({ active: 2, inactive: 0, staff: 1, 'preset-mismatch': 1, 'never-logged-in': 0, 'stale-login': 1 });
    });

    it('sorts by last login, access and site, also across pages', async () => {
        await expect(names({ status: 'active', sortBy: 'lastActiveAt', sortOrder: 'DESC' })).resolves.toEqual(['Fajar', 'Ani', 'Dedi', 'Euis', 'Budi "B"', 'Cici']);
        await expect(names({ status: 'active', sortBy: 'lastActiveAt', sortOrder: 'ASC', limit: 2 })).resolves.toEqual(['Cici', 'Budi "B"']);
        await expect(names({ status: 'active', sortBy: 'access', limit: 3 })).resolves.toEqual(['Fajar', 'Euis', 'Cici']);
        await expect(names({ status: 'active', sortBy: 'site', limit: 2 })).resolves.toEqual(['Ani', 'Euis']);
    });

    it('exports what the filters list, keeps accounts without a site, and escapes quotes', async () => {
        const csv = (await importer.exportUsers(['fullName'], { status: 'active', segment: 'stale-login' })).data;
        expect(csv.split('\n')).toEqual(['fullName', '"Budi ""B"""', '"Euis"']);

        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await importer.exportUsersXlsx('ALL', ['fullName']) as never);
        expect(workbook.worksheets.map((sheet) => [sheet.name, sheet.rowCount])).toEqual([['AAA', 3], ['Tanpa site', 6], ['Summary', 3]]);
    });
});

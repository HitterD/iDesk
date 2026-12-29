import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { HandlingTeam } from '../ticketing/entities/ticket.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { ReportType, ScheduleType, TargetAgentCategory, type ScheduledReportConfig } from './entities/scheduled-report-config.entity';
import { DynamicScheduledReportsService } from './generators/dynamic-scheduled-reports.service';
import { TicketVolumeReport } from './generators/ticket-volume.report';
import { fmtWorkDuration } from './overview/report-overview.format';
import {
    AGENT_ANDI, AGENT_BUDI, AGENT_DEV, AGENT_TAMU, SITE_A, SITE_B,
    type FixtureTicket, doneTicket, download, dumpWorkbook, fakeTicketRepo, findRow, fixtureTicket, listedTickets, loadWorkbook, reportStack, rowValues, wib,
} from './report-workbook.fixture';

const NOW = wib('2026-12-28T09:59:00');
const ADMIN = { user: { id: 'u1', role: UserRole.ADMIN, siteId: null } };

const tickets: FixtureTicket[] = [
    // October: one done across a weekend (working time is far shorter than clock time), one cancelled.
    doneTicket('OKT-1', '2026-10-02T16:00:00', '2026-10-02T16:30:00', '2026-10-05T09:00:00'),
    fixtureTicket('OKT-2', '2026-10-06T09:00:00', { status: 'CANCELLED' }),
    // November.
    doneTicket('NOV-1', '2026-11-03T08:00:00', '2026-11-03T09:00:00', '2026-11-03T12:00:00', { agent: AGENT_BUDI, priority: 'HIGH' }),
    fixtureTicket('NOV-2', '2026-11-04T08:00:00', { status: 'IN_PROGRESS', agent: AGENT_BUDI }),
    // December, including the first and last minutes of the month in WIB.
    doneTicket('DES-1', '2026-12-01T00:00:30', '2026-12-01T08:10:00', '2026-12-01T10:00:00'),
    fixtureTicket('DES-2', '2026-12-28T08:00:00', { agent: null }),
    fixtureTicket('DES-3', '2026-12-10T08:00:00', { status: 'WAITING_VENDOR', agent: AGENT_TAMU }),
    // Outside the range, the site or the team.
    doneTicket('SEP-1', '2026-09-30T23:59:00', '2026-10-01T08:30:00', '2026-10-01T09:00:00'),
    doneTicket('LAIN-SITE', '2026-12-02T08:00:00', '2026-12-02T08:30:00', '2026-12-02T09:00:00', { siteId: SITE_B, agent: AGENT_TAMU }),
    doneTicket('TIM-DEV', '2026-12-03T08:00:00', '2026-12-03T08:30:00', '2026-12-03T09:00:00', { handlingTeam: 'WEB_DEV', agent: AGENT_DEV }),
];

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

const excel = (start: string, end: string, team?: string, siteId?: string, req: any = ADMIN) =>
    download((res) => reportStack(tickets).controller.exportCustomExcel(res, req, start, end, siteId, team));
const agentsExcel = (start: string, end: string, team?: string, siteId?: string, req: any = ADMIN) =>
    download((res) => reportStack(tickets).controller.exportAgentsExcel(res, req, start, end, siteId, team));

describe('one summary workbook for a month, a quarter and any range', () => {
    it('gives the same file for 1-31 December as for the month of December', async () => {
        const byRange = await excel('2026-12-01', '2026-12-31', 'OPS_SUPPORT', SITE_A);
        const byMonth = await download((res) => reportStack(tickets).controller.exportExcel(res, ADMIN, 12, 2026, SITE_A, 'OPS_SUPPORT'));
        expect(byRange.filename).toBe('monthly-report-12-2026.xlsx');
        expect(byMonth.filename).toBe(byRange.filename);
        expect(dumpWorkbook(byRange.workbook)).toEqual(dumpWorkbook(byMonth.workbook));
        expect(byRange.workbook.worksheets.map((s) => s.name)).toEqual(['Executive Dashboard', 'Detail Tiket']);
        const sheet = byRange.workbook.getWorksheet('Executive Dashboard')!;
        expect(sheet.getCell('A2').value).toBe('LAPORAN EKSEKUTIF BULANAN (MONTHLY REPORT) — DESEMBER 2026');
        expect(findRow(sheet, 'RINGKASAN PER BULAN (BERDASARKAN BULAN TIKET DIBUAT)')).toBe(0);
        expect(sheet.getColumn(1).width).toBeGreaterThanOrEqual(38);
    });

    it.each([
        ['2026-10-01', '2026-12-31', 'LAPORAN EKSEKUTIF KUARTALAN (QUARTERLY REPORT) — KUARTAL 4 2026', 'quarterly-report-q4-2026.xlsx'],
        ['2026-10-01', '2026-12-28', 'LAPORAN EKSEKUTIF PERIODE (PERIOD REPORT) — 1 OKT – 28 DES 2026', 'period-report-2026-10-01-to-2026-12-28.xlsx'],
    ])('titles and names %s to %s', async (start, end, title, filename) => {
        const { workbook, filename: got } = await excel(start, end);
        expect(got).toBe(filename);
        expect(workbook.getWorksheet('Executive Dashboard')!.getCell('A2').value).toBe(title);
    });

    it('adds a month table whose totals equal the period totals', async () => {
        const { workbook } = await excel('2026-10-01', '2026-12-28');
        const sheet = workbook.getWorksheet('Executive Dashboard')!;
        const header = findRow(sheet, 'Bulan');
        const months = [1, 2, 3].map((i) => rowValues(sheet, header + i));
        const total = rowValues(sheet, header + 4);
        expect(months.map((m) => m[0])).toEqual(['Oktober 2026', 'November 2026', 'Desember 2026 (s.d. 28 Des)']);
        expect(total[0]).toBe('Total');
        for (const column of [1, 2, 3, 4]) {
            expect(months.reduce((sum, m) => sum + Number(m[column]), 0)).toBe(total[column]);
        }
        // Masuk, dibatalkan, terselesaikan, masih aktif.
        expect(total.slice(1, 5)).toEqual([9, 1, 5, 3]);
        expect(rowValues(sheet, findRow(sheet, 'Total Tiket Terdaftar'))[1]).toBe(total[1]);
    });

    it('marks a partly covered first month', async () => {
        const { workbook } = await excel('2026-10-15', '2026-11-30');
        const sheet = workbook.getWorksheet('Executive Dashboard')!;
        expect(sheet.getRow(findRow(sheet, 'Bulan') + 1).getCell(1).value).toBe('Oktober 2026 (mulai 15 Okt)');
    });

    it.each([
        ['2026-12-28', '2027-01-03', false],
        ['2026-11-15', '2026-12-14', false],
        ['2026-11-15', '2026-12-15', true],
        ['2026-10-01', '2026-12-28', true],
        // A month that starts late ends with February: 30 Jan–28 Feb is one month.
        ['2027-01-30', '2027-02-28', false],
        ['2027-01-30', '2027-03-01', true],
    ])('has a month table for %s to %s only when longer than one month (%s)', async (start, end, shown) => {
        jest.setSystemTime(wib('2027-03-15T09:00:00'));
        const overview = await reportStack(tickets).overviewService.getExportData(start, end, {});
        // The two PDFs draw their month table from these rows.
        expect(overview.monthly.length > 0).toBe(shown);
        expect(overview.agentMonthly.length > 0).toBe(shown);
        const sheet = (await excel(start, end)).workbook.getWorksheet('Executive Dashboard')!;
        expect(findRow(sheet, 'RINGKASAN PER BULAN (BERDASARKAN BULAN TIKET DIBUAT)') > 0).toBe(shown);
    });

    it('shows the same working-time averages as the page and the PDF', async () => {
        const overview = await reportStack(tickets).overviewService.getExportData('2026-10-01', '2026-12-28', {});
        const { workbook } = await excel('2026-10-01', '2026-12-28');
        const dashboard = workbook.getWorksheet('Executive Dashboard')!;
        const expected = fmtWorkDuration(overview.kpis.avgResolutionMinutes);
        expect(expected).toMatch(/jam kerja$/);
        expect(rowValues(dashboard, findRow(dashboard, 'Rata-rata Durasi Resolusi'))[1]).toBe(expected);
        expect(JSON.stringify(dumpWorkbook(workbook))).toContain(`Rata-rata waktu penyelesaian tiket adalah ${expected}.`);

        const agents = (await agentsExcel('2026-10-01', '2026-12-28')).workbook.getWorksheet('Kinerja Teknisi')!;
        const totals = rowValues(agents, findRow(agents, 'Total Tim'));
        expect(totals.slice(1, 3)).toEqual([overview.agentTotals.assigned, overview.agentTotals.resolved]);
        expect(totals[4]).toBe(fmtWorkDuration(overview.agentTotals.avgResponseMinutes));
        expect(totals[5]).toBe(fmtWorkDuration(overview.agentTotals.avgResolutionMinutes));
        for (const agent of overview.agents) {
            const row = rowValues(agents, findRow(agents, agent.name));
            expect(row.slice(4, 6)).toEqual([fmtWorkDuration(agent.avgResponseMinutes), fmtWorkDuration(agent.avgResolutionMinutes)]);
        }
    });

    it('counts a weekend as no working time', async () => {
        const { workbook } = await excel('2026-10-01', '2026-10-31', 'OPS_SUPPORT', SITE_A);
        const sheet = workbook.getWorksheet('Executive Dashboard')!;
        // Friday 16.00 to Monday 09.00 = 2 working hours, not 65 clock hours.
        expect(rowValues(sheet, findRow(sheet, 'Rata-rata Durasi Resolusi'))[1]).toBe('2,0 jam kerja');
    });

    it.each([
        ['2026-12-28T09:59:00', '28 Desember 2026 pukul 09.59 WIB'],
        ['2027-01-01T00:05:00', '1 Januari 2027 pukul 00.05 WIB'],
        ['2027-01-01T06:59:00', '1 Januari 2027 pukul 06.59 WIB'],
    ])('stamps Generated in WIB at %s', async (now, stamp) => {
        jest.setSystemTime(wib(now));
        for (const { workbook } of [await excel('2026-12-01', '2026-12-31'), await agentsExcel('2026-12-01', '2026-12-31')]) {
            expect(String(workbook.worksheets[0].getCell('A3').value)).toContain(`Generated: ${stamp}`);
        }
    });

    it('accepts 366 days and refuses more with a clear message', async () => {
        await expect(excel('2028-01-01', '2028-12-31')).resolves.toBeDefined();
        for (const call of [excel('2026-01-01', '2027-01-02'), agentsExcel('2026-01-01', '2027-01-02')]) {
            await expect(call).rejects.toThrow(new BadRequestException('Rentang laporan maksimal 366 hari'));
        }
    });

    it('refuses a month that does not exist', async () => {
        const call = download((res) => reportStack(tickets).controller.exportExcel(res, ADMIN, 13, 2026));
        await expect(call).rejects.toBeInstanceOf(BadRequestException);
    });
});

const agentReq = (role: UserRole, siteId: string) => ({ user: { id: role, role, siteId } });
const recipient = (role: UserRole, siteId = SITE_A) => ({ id: role, email: `${role}@example.com`, isActive: true, role, siteId });
const SUPPORT = recipient(UserRole.AGENT);
/** Dev agents work across sites, so this one belongs to another site. */
const WEB_DEV = recipient(UserRole.AGENT_WEB_DEV, SITE_B);

/** Runs a stored schedule through the real report services and returns every mail, in recipient order. */
async function scheduled(reportType: ReportType, extra: Partial<ScheduledReportConfig> = {}, recipients = [SUPPORT]) {
    const config = {
        id: 'cfg', name: 'n', reportType, schedule: ScheduleType.MONTHLY, sendTime: '08:00', siteId: SITE_A,
        recipientUserIds: recipients.map((r) => r.id), targetAgentCategory: null, targetTeam: null, isActive: true, ...extra,
    } as ScheduledReportConfig;
    const deliver = jest.fn(async (messages: any[]) => messages.map(() => ({ delivered: true })));
    const save = async (x: unknown) => x;
    const { workbookService, reportsService } = reportStack(tickets);
    const service = new DynamicScheduledReportsService(
        { findOne: async () => config, save } as any, { create: (x: unknown) => x, save } as any, null as any,
        new TicketVolumeReport(fakeTicketRepo(tickets) as any), workbookService, reportsService, { deliver } as any,
        { findByIds: async () => recipients } as any, null as any,
    );
    await service.runReport('cfg');
    return Promise.all(deliver.mock.calls.flatMap(([messages]) => messages).map(async (mail) => ({
        to: mail.to as string,
        subject: mail.subject as string,
        filename: mail.attachments[0].filename as string,
        workbook: await loadWorkbook(mail.attachments[0].content),
    })));
}

const metric = (workbook: Awaited<ReturnType<typeof loadWorkbook>>, label: string) => {
    const sheet = workbook.worksheets[0];
    return rowValues(sheet, findRow(sheet, label))[1];
};

describe('scheduled reports (stored configs, no data change)', () => {
    // Sent in January, so MONTHLY covers December.
    beforeEach(() => jest.setSystemTime(wib('2027-01-01T08:00:00')));

    it('mails the same file as the download, scoped to the config site and team', async () => {
        const [mailed] = await scheduled(ReportType.MONTHLY_SUMMARY, { targetTeam: HandlingTeam.OPS_SUPPORT });
        const downloaded = await excel('2026-12-01', '2026-12-31', 'OPS_SUPPORT', SITE_A);
        expect(mailed.filename).toBe(downloaded.filename);
        expect(dumpWorkbook(mailed.workbook)).toEqual(dumpWorkbook(downloaded.workbook));
        expect(listedTickets(mailed.workbook)).toEqual(['DES-1', 'DES-2', 'DES-3']);
    });

    it('mails every recipient every team of the site when the schedule has no team', async () => {
        const [support, webDev] = await scheduled(ReportType.MONTHLY_SUMMARY, {}, [SUPPORT, WEB_DEV]);
        // Two teams (DES-*, TIM-DEV); another site's ticket (LAIN-SITE) stays out.
        const everyTeam = ['DES-1', 'DES-2', 'DES-3', 'TIM-DEV'];
        expect(listedTickets(support.workbook)).toEqual(everyTeam);
        expect(listedTickets(webDev.workbook)).toEqual(everyTeam);
        expect(webDev.subject).toBe(support.subject);
        expect(support.subject).toContain('Semua Tim');
        const downloaded = await excel('2026-12-01', '2026-12-31', undefined, SITE_A);
        expect(dumpWorkbook(support.workbook)).toEqual(dumpWorkbook(downloaded.workbook));
        expect(dumpWorkbook(webDev.workbook)).toEqual(dumpWorkbook(downloaded.workbook));
    });

    it('puts every team of the site in the technician workbook', async () => {
        const [support, webDev] = await scheduled(ReportType.AGENT_PERFORMANCE, {}, [SUPPORT, WEB_DEV]);
        for (const { workbook } of [support, webDev]) {
            expect(listedTickets(workbook)).toEqual(['DES-1', 'TIM-DEV']);
            expect(findRow(workbook.worksheets[0], AGENT_ANDI.fullName)).toBeGreaterThan(0);
            expect(findRow(workbook.worksheets[0], AGENT_DEV.fullName)).toBeGreaterThan(0);
        }
    });

    it('counts every team of the site, and no other site, in the ticket volume', async () => {
        const [support, webDev] = await scheduled(ReportType.TICKET_VOLUME, {}, [SUPPORT, WEB_DEV]);
        expect(metric(support.workbook, 'Total Tiket Masuk (Created)')).toBe(4);
        expect(metric(webDev.workbook, 'Total Tiket Masuk (Created)')).toBe(4);
    });

    it.each([HandlingTeam.WEB_DEV, 'ALL_DEV' as const])('holds only the %s tickets when the schedule names that team', async (targetTeam) => {
        const [webDev] = await scheduled(ReportType.MONTHLY_SUMMARY, { targetTeam }, [WEB_DEV]);
        expect(listedTickets(webDev.workbook)).toEqual(['TIM-DEV']);
    });

    it('mails the technician workbook with the legacy agent category', async () => {
        const [mailed] = await scheduled(ReportType.AGENT_PERFORMANCE, { targetAgentCategory: TargetAgentCategory.REGULAR });
        const downloaded = await agentsExcel('2026-12-01', '2026-12-31', 'OPS_SUPPORT', SITE_A);
        expect(mailed.filename).toBe('kinerja-teknisi_2026-12-01_2026-12-31.xlsx');
        expect(dumpWorkbook(mailed.workbook)).toEqual(dumpWorkbook(downloaded.workbook));
        expect(listedTickets(mailed.workbook)).toEqual(['DES-1']);
    });
});

describe('site and team scope of the ticket list', () => {
    const agentA = { user: { id: AGENT_ANDI.id, role: UserRole.AGENT, siteId: SITE_A } };
    const inSiteA = ['DES-1', 'DES-2', 'DES-3', 'NOV-1', 'NOV-2', 'OKT-1', 'OKT-2'];

    it('keeps a site agent to their own site and team in a range download', async () => {
        const { workbook } = await excel('2026-10-01', '2026-12-28', undefined, undefined, agentA);
        expect(listedTickets(workbook)).toEqual(inSiteA);
    });

    it('refuses another site or team', async () => {
        await expect(excel('2026-10-01', '2026-12-28', undefined, SITE_B, agentA)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(agentsExcel('2026-10-01', '2026-12-28', 'WEB_DEV', undefined, agentA)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lists in the technician workbook only the tickets Total Tim counts', async () => {
        const { workbook, filename } = await agentsExcel('2026-10-01', '2026-12-28', undefined, undefined, agentA);
        expect(filename).toBe('kinerja-teknisi_2026-10-01_2026-12-28.xlsx');
        expect(workbook.worksheets.map((s) => s.name)).toEqual(['Kinerja Teknisi', 'Detail Tiket']);
        // Cancelled, unassigned and the visiting agent's ticket are not counted.
        expect(listedTickets(workbook)).toEqual(['DES-1', 'NOV-1', 'NOV-2', 'OKT-1']);
        const sheet = workbook.getWorksheet('Kinerja Teknisi')!;
        expect(sheet.getCell('A2').value).toBe('LAPORAN KINERJA TEKNISI (TECHNICIAN PERFORMANCE) — 1 OKT – 28 DES 2026');
        expect(rowValues(sheet, findRow(sheet, 'Total Tim'))[1]).toBe(listedTickets(workbook).length);
        expect(findRow(sheet, AGENT_TAMU.fullName)).toBe(0);
    });
});

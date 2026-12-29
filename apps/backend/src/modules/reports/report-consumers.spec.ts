import * as ExcelJS from 'exceljs';
import { PassThrough } from 'stream';
import { PDFGeneratorService } from './generators/pdf-generator.service';
import { ReportCanvas, fmtMinutes, fmtHours, fmtPct } from './generators/report-pdf-canvas';
import { DynamicScheduledReportsService } from './generators/dynamic-scheduled-reports.service';
import { buildAgentSheet } from './excel/agent-performance.sheet';
import { EXCEL_COLORS } from './utils/excel-styles.util';
import { generateExecutiveInsights } from './utils/executive-insights.util';

const range = { startDate: new Date('2026-09-30T17:00:00Z'), endDate: new Date('2026-10-31T16:59:59Z') };
// Cancelled tickets never reach agent metrics: totalAssigned ("Tugas") is already net of them.
const agent = (name: string, assigned: number, resolved: number, evaluated: number, compliant: number) => ({
    agentId: name, agentName: name,
    totalAssigned: assigned, totalResolved: resolved,
    slaEvaluated: evaluated, slaCompliant: compliant, slaBreached: evaluated - compliant,
    responseSamples: 0, responseTotalMinutes: 0, resolutionSamples: 0, resolutionTotalMinutes: 0,
    resolutionRate: assigned ? resolved / assigned * 100 : null,
    slaComplianceRate: evaluated ? compliant / evaluated * 100 : null,
    avgResponseTimeMinutes: null, avgResolutionTimeMinutes: null, ticketsByPriority: {},
});
const agents = [agent('Small', 1, 1, 1, 1), agent('Large', 99, 49, 99, 49), agent('Unknown', 0, 0, 0, 0)];
const volume = { daily: [], byStatus: {}, byCategory: {}, byPriority: {}, summary: {
    totalCreated: 104, totalCancelled: 4, totalEligible: 100, totalResolved: 50, totalPending: 50,
    resolutionRate: 50, avgPerDay: 1, peakDay: '', peakCount: 0,
} };
async function cells(buffer: Buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const text: string[] = [];
    wb.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => text.push(String(cell.value ?? '')))));
    return text;
}

describe('active report consumers', () => {
    afterEach(() => jest.restoreAllMocks());
    it('formats missing rates and times honestly', () => {
        expect(fmtMinutes(null)).toBe('—');
        expect(fmtHours(null as any)).toBe('—');
        expect(fmtPct(null as any)).toBe('—');
        expect(fmtMinutes(0.5)).toBe('<1 menit');
    });
    it('does not infer active tickets or unsupported SLA severity', () => {
        const text = generateExecutiveInsights({ totalTickets: 10, resolvedTickets: 8, cancelledTickets: 2,
            eligibleTickets: 8, resolutionRate: 100, slaComplianceRate: null, topPerformer: { name: 'A', count: 8 } } as any).join(' ');
        expect(text).not.toContain('2 masih aktif');
        expect(text).not.toContain('SLA) mencapai 0.0%');
        expect(text).toContain('penyelesaian terbanyak');
        expect(generateExecutiveInsights({ totalTickets: 1, slaComplianceRate: 100 }).join(' ')).not.toContain('mayor');
    });
    it('renders PDF weighted ratios, ranked names, missing times and cohort', async () => {
        const kpis = jest.spyOn(ReportCanvas.prototype, 'kpis');
        const header = jest.spyOn(ReportCanvas.prototype, 'header');
        const table = jest.spyOn(ReportCanvas.prototype, 'table');
        const res: any = new PassThrough(); res.setHeader = jest.fn(); res.resume();
        await new PDFGeneratorService().generateAgentPerformancePDF(res, agents, { title: 'Test', siteId: 'selected' } as any);
        expect(JSON.stringify(kpis.mock.calls)).toContain('50,0%');
        expect(JSON.stringify(kpis.mock.calls)).toContain('Penyelesaian terbanyak');
        expect(JSON.stringify(table.mock.calls)).toContain('—');
        expect(JSON.stringify(table.mock.calls)).not.toMatch(/lintas site|batal|eligible/i);
        expect(JSON.stringify(header.mock.calls)).toContain('Tiket dibuat dalam periode; status saat laporan diambil');
    });
    it('renders real scheduled volume workbook cells with a one-decimal daily average', async () => {
        const service: any = new DynamicScheduledReportsService(null as any, null as any, null as any, null as any, null as any, null as any, null as any, null as any, null as any);
        const busy = { ...volume, summary: { ...volume.summary, avgPerDay: 9.2 } };
        const text = await cells(await service.buildVolumeExcel(busy, range, 'Site S1 — Team'));
        expect(text.join(' ')).toContain('Site S1 — Team');
        expect(text.join(' ')).toContain('Tiket dibuat dalam periode; status saat laporan diambil');
        expect(text.join(' ')).toContain('Rata-rata 9,2 tiket/hari');
        expect(text.join(' ')).toContain('Dibatalkan');
        expect(text.join(' ')).not.toContain('null%');
    });
    it('leaves unevaluated SLA uncoloured and unmeasured times blank in the technician workbook', async () => {
        const wb = new ExcelJS.Workbook();
        const totals = { assigned: 12, resolved: 8, pending: 4, resolutionRate: 66.67, avgResponseMinutes: 40, firstResponseEvaluated: 0,
            firstResponseMet: 0, firstResponseRate: null, avgResolutionMinutes: null, slaEvaluated: 10, slaMet: 9, slaBreached: 1,
            slaRate: 90, ratingAvg: null, ratingCount: 0 };
        const row = { ...totals, agentId: 'h', name: 'Andi Contoh', byPriority: [], breachedTickets: [] };
        const nobody = { ...row, agentId: 'n', name: 'Nobody', assigned: 0, resolved: 0, resolutionRate: null, avgResponseMinutes: null, slaEvaluated: 0, slaRate: null };
        buildAgentSheet(wb, { title: 'T', periodLabel: 'P', scopeLabel: 'S', agents: [row, nobody], totals });
        const sheet = wb.getWorksheet('Kinerja Teknisi')!;
        expect((sheet.getRow(5).values as unknown[]).slice(1)).toEqual(
            ['Nama Teknisi', 'Tugas', 'Diselesaikan', 'Tingkat Resolusi (%)', 'Rata-rata Respon', 'Rata-rata Resolusi', 'Kepatuhan SLA (%)']);
        expect((sheet.getRow(6).values as unknown[]).slice(1)).toEqual(['Andi Contoh', 12, 8, '66,7%', '40 mnt kerja', '—', '90,0%']);
        expect(sheet.getRow(6).getCell(7).font?.color?.argb).toBe(EXCEL_COLORS.positive);
        expect(sheet.getRow(7).getCell(7).value).toBe('—');
        expect(sheet.getRow(7).getCell(7).font?.color?.argb).not.toBe(EXCEL_COLORS.critical);
        expect(sheet.getRow(8).getCell(1).value).toBe('Total Tim');
    });
    describe('PDF cohort labels', () => {
        const COHORT = 'Tiket dibuat dalam periode; status saat laporan diambil';
        const open = () => { const res: any = new PassThrough(); res.setHeader = jest.fn(); res.resume(); return res; };

        it('keeps the Manager Report PDF on its original wording (separate resolvedAt contract)', async () => {
            const header = jest.spyOn(ReportCanvas.prototype, 'header');
            const kpis = jest.spyOn(ReportCanvas.prototype, 'kpis');
            await new PDFGeneratorService().generateManagerReportPDF(open(), {
                period: '2026-10-01 to 2026-10-31', sites: ['SPJ'], summary: { totalTickets: 10, resolvedTickets: 5, slaComplianceRate: 90, siteCount: 1, agentCount: 1 },
            } as any, { title: 'Manager' });
            expect(JSON.stringify(header.mock.calls)).not.toContain(COHORT);
            expect(JSON.stringify(kpis.mock.calls)).toContain('dari total');
            expect(JSON.stringify(kpis.mock.calls)).not.toContain('dari tiket eligible');
        });

        it('keeps the volume and monthly PDFs on the cohort header', async () => {
            const header = jest.spyOn(ReportCanvas.prototype, 'header');
            const service = new PDFGeneratorService();
            await service.generateTicketVolumePDF(open(), volume as any, { title: 'Volume', dateRange: range });
            await service.generateMonthlySummaryPDF(open(), { month: 10, year: 2026, totalTickets: 10, resolvedTickets: 8, openTickets: 0, avgResolutionTimeHours: null }, { title: 'Bulanan' });
            expect(header.mock.calls.filter(([info]) => info.period.includes(COHORT))).toHaveLength(2);
        });
    });
});

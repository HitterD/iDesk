import * as ExcelJS from 'exceljs';
import { PassThrough } from 'stream';
import { DEFAULT_SLA_CONFIGS, WORK_MINUTES_PER_DAY } from '../sla-config/sla-defaults';
import { TicketCancelReasonCode } from '../ticketing/ticket-cancel.constants';
import { buildDetailTicketSheet } from './excel/detail-ticket.sheet';
import { buildMonthlyDashboardSheet } from './excel/monthly-dashboard.sheet';
import { PDFGeneratorService } from './generators/pdf-generator.service';
import { EXCEL_COLORS } from './utils/excel-styles.util';
import { extractMonthlyPdfExceptions, summarizePrioritySla, type TicketReportInput } from './utils/sla-report.util';

const SCHEDULE = {
    workDays: [1, 2, 3, 4, 5],
    startTime: 480,
    endTime: 1020,
    timezone: 'Asia/Jakarta',
    holidays: [],
};

const wib = (iso: string) => new Date(`${iso}+07:00`);

describe('Monthly Excel & PDF Reports (Panel 4, 5, 6, 7)', () => {
    const asOf = wib('2026-10-10T12:00:00');
    const tickets: TicketReportInput[] = [
        {
            id: 't-1',
            ticketNumber: 'OPS-2026-0001',
            title: 'Server ERP down',
            status: 'RESOLVED',
            priority: 'CRITICAL',
            category: 'Infrastructure',
            criticalReason: 'Production down',
            resolutionNote: 'Service direstart dan failover database aktif normal.',
            createdAt: wib('2026-10-01T08:00:00'),
            resolvedAt: wib('2026-10-01T15:00:00'),
            slaTarget: wib('2026-10-06T17:00:00'),
            firstResponseAt: wib('2026-10-01T09:00:00'),
            firstResponseTarget: wib('2026-10-01T12:00:00'),
            totalWaitingVendorMinutes: 0,
            updatedAt: wib('2026-10-01T15:05:00'),
            user: { fullName: 'Rina Pemohon' },
            assignedTo: { fullName: 'Budi Teknisi' },
        },
        {
            id: 't-2',
            ticketNumber: 'OPS-2026-0002',
            title: 'Laptop mati total',
            status: 'WAITING_VENDOR',
            priority: 'HIGH',
            category: 'Hardware',
            vendorNote: 'Menunggu penggantian mainboard',
            waitingVendorAt: wib('2026-10-05T10:00:00'),
            lastPausedAt: wib('2026-10-05T10:00:00'),
            createdAt: wib('2026-10-02T08:00:00'),
            slaTarget: wib('2026-10-08T17:00:00'),
            totalWaitingVendorMinutes: 270,
            updatedAt: wib('2026-10-05T10:00:00'),
            user: { fullName: 'Dian User' },
            assignedTo: { fullName: 'Budi Teknisi' },
        },
        {
            id: 't-3',
            ticketNumber: 'OPS-2026-0003',
            title: 'Salah kirim form cuti',
            status: 'CANCELLED',
            priority: 'LOW',
            cancelReasonCode: TicketCancelReasonCode.WRONG_SUBMISSION,
            cancelReason: 'Salah tujuan tim',
            createdAt: wib('2026-10-03T09:00:00'),
            updatedAt: wib('2026-10-03T09:30:00'),
            user: { fullName: 'Tono Staff' },
        },
        {
            id: 't-4',
            ticketNumber: 'OPS-2026-0004',
            title: 'Printer lambat',
            status: 'RESOLVED',
            priority: 'MEDIUM',
            createdAt: wib('2026-10-01T08:00:00'),
            resolvedAt: wib('2026-10-09T14:00:00'),
            slaTarget: wib('2026-10-09T10:00:00'),
            firstResponseAt: wib('2026-10-01T10:00:00'),
            firstResponseTarget: wib('2026-10-02T17:00:00'),
            resolutionNote: null,
            updatedAt: wib('2026-10-09T14:00:00'),
            user: { fullName: 'Eko User' },
            assignedTo: { fullName: 'Andi Teknisi' },
        },
    ];

    it('builds Monthly Excel Dashboard + 14-col Detail Tiket matching Panel 4 & 5', async () => {
        const wb = new ExcelJS.Workbook();
        const slaSummary = summarizePrioritySla(tickets, { asOf });

        buildMonthlyDashboardSheet(wb, {
            title: 'LAPORAN EKSEKUTIF BULANAN (MONTHLY REPORT) — OKTOBER 2026',
            periodLabel: 'Oktober 2026',
            startDate: wib('2026-10-01T00:00:00'),
            endDate: wib('2026-10-31T23:59:59'),
            scopeLabel: 'PT Santos Jaya Abadi — All Sites',
            kpis: { created: 4, resolved: 2, cancelled: 1, eligible: 3, pending: 1, resolutionRate: 66.7, avgResolutionMinutes: 1440 },
            monthly: [],
            schedule: SCHEDULE,
            byPriority: { CRITICAL: 1, HIGH: 1, MEDIUM: 1, LOW: 1 },
            byCategory: { Infrastructure: 1 },
            byStatus: { RESOLVED: 2, WAITING_VENDOR: 1, CANCELLED: 1 },
            slaConfigs: DEFAULT_SLA_CONFIGS,
            slaSummary,
            workMinutesPerDay: WORK_MINUTES_PER_DAY,
        });

        buildDetailTicketSheet(wb, {
            tickets,
            asOf,
            schedule: SCHEDULE,
        });

        const dashSheet = wb.getWorksheet('Executive Dashboard')!;
        const detailSheet = wb.getWorksheet('Detail Tiket')!;
        expect(dashSheet).toBeDefined();
        expect(detailSheet).toBeDefined();

        // Check headers & far-right Update Terakhir column (col 14 = N)
        const headers = (detailSheet.getRow(1).values as unknown[]).slice(1);
        expect(headers).toHaveLength(14);
        expect(headers[10]).toBe('Status SLA');
        expect(headers[11]).toBe('Jeda Vendor');
        expect(headers[12]).toBe('Keterangan');
        expect(headers[13]).toBe('Update Terakhir');

        // Row 1 (t-1 CRITICAL RESOLVED) -> green Memenuhi SLA, bold red Blocker, justification + resolutionNote
        const row1 = detailSheet.getRow(2);
        expect(row1.getCell(4).value).toBe('Blocker');
        expect(row1.getCell(4).font?.color?.argb).toBe(EXCEL_COLORS.critical);
        expect(row1.getCell(11).value).toBe('Memenuhi SLA');
        expect(row1.getCell(11).font?.color?.argb).toBe(EXCEL_COLORS.positive);
        expect(String(row1.getCell(13).value)).toContain('Justifikasi: Production down.');

        // Row 2 (t-2 WAITING_VENDOR) -> running, vendor pause formatted, vendor note with sejak
        const row2 = detailSheet.getRow(3);
        expect(row2.getCell(12).value).toBe('4,5 jam kerja');
        expect(String(row2.getCell(13).value)).toContain('Vendor: Menunggu penggantian mainboard · sejak');

        // Row 3 (t-3 CANCELLED) -> italic muted "Tidak dinilai", CANCELLED reason
        const row3 = detailSheet.getRow(4);
        expect(row3.getCell(11).value).toBe('Tidak dinilai');
        expect(row3.getCell(11).font?.italic).toBe(true);
        expect(String(row3.getCell(13).value)).toContain('CANCELLED:');

        // Row 4 (t-4 legacy null resolutionNote) -> "(tidak ada catatan)", breached (+4 jam kerja)
        const row4 = detailSheet.getRow(5);
        expect(row4.getCell(11).value).toBe('Melewati SLA (+4 jam kerja)');
        expect(row4.getCell(11).font?.color?.argb).toBe(EXCEL_COLORS.critical);
        expect(row4.getCell(13).value).toBe('(tidak ada catatan)');

        const dashText: string[] = [];
        dashSheet.eachRow((r) => r.eachCell((c) => dashText.push(String(c.value ?? ''))));
        expect(dashText.join(' ')).toContain('TARGET SLA PER PRIORITAS');
        expect(dashText.join(' ')).toContain('KEPATUHAN SLA PER PRIORITAS');
    });

    it('generates Monthly Summary PDF (Portrait) and Agent Performance PDF (Landscape) with Panel 6 & 7 sections', async () => {
        const pdf = new PDFGeneratorService();
        const slaSummary = summarizePrioritySla(tickets, { asOf });
        const exceptions = extractMonthlyPdfExceptions(tickets, { asOf, schedule: SCHEDULE });

        const resMonthly: any = new PassThrough();
        resMonthly.setHeader = jest.fn();
        const monthlyChunks: Buffer[] = [];
        resMonthly.on('data', (c: Buffer) => monthlyChunks.push(c));
        await pdf.generateMonthlySummaryPDF(resMonthly, {
            month: 10,
            year: 2026,
            totalTickets: 4,
            resolvedTickets: 2,
            openTickets: 1,
            cancelledTickets: 1,
            eligibleTickets: 3,
            resolutionRate: 66.7,
            avgResolutionTimeHours: 24,
            slaConfigs: DEFAULT_SLA_CONFIGS,
            slaSummary,
            breachedTickets: exceptions.breached,
            cancelledDetails: exceptions.cancelled,
        }, { title: 'Ringkasan Bulanan' });
        await new Promise((resolve) => resMonthly.on('end', resolve));
        expect(Buffer.concat(monthlyChunks).subarray(0, 5).toString()).toBe('%PDF-');

        const resAgent: any = new PassThrough();
        resAgent.setHeader = jest.fn();
        const agentChunks: Buffer[] = [];
        resAgent.on('data', (c: Buffer) => agentChunks.push(c));
        await pdf.generateAgentPerformancePDF(resAgent, [
            {
                agentId: 'a1',
                agentName: 'Budi Teknisi',
                totalAssigned: 12,
                totalResolved: 11,
                slaEvaluated: 10,
                slaCompliant: 9,
                slaBreached: 1,
                responseSamples: 12,
                responseTotalMinutes: 180,
                resolutionSamples: 11,
                resolutionTotalMinutes: 1650,
                resolutionRate: 91.7,
                slaComplianceRate: 90,
                avgResponseTimeMinutes: 15,
                avgResolutionTimeMinutes: 150,
                firstResponseEvaluated: 12,
                firstResponseCompliant: 11,
                firstResponseComplianceRate: 91.7,
                slaByPriority: {
                    LOW: { evaluated: 2, compliant: 2, rate: 100 },
                    MEDIUM: { evaluated: 4, compliant: 4, rate: 100 },
                    HIGH: { evaluated: 2, compliant: 2, rate: 100 },
                    CRITICAL: { evaluated: 2, compliant: 1, rate: 50 },
                },
                ticketsByPriority: { LOW: 2, MEDIUM: 4, HIGH: 4, CRITICAL: 2 },
            },
        ], { title: 'Kinerja Teknisi' });
        await new Promise((resolve) => resAgent.on('end', resolve));
        expect(Buffer.concat(agentChunks).subarray(0, 5).toString()).toBe('%PDF-');
    });
});

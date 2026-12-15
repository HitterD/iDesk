import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Response } from 'express';
import { Ticket } from '../ticketing/entities/ticket.entity';
import { TicketMessage } from '../ticketing/entities/ticket-message.entity';
import { TICKET_DONE_STATUSES_SQL } from '../ticketing/utils/ticket-status-sql.util';
import { findNonSlaTicketIds } from '../ticketing/utils/non-sla-ticket.util';
import { SlaConfigService } from '../sla-config/sla-config.service';
import { BusinessHoursService } from '../sla-config/business-hours.service';
import { DEFAULT_SLA_CONFIGS, WORK_MINUTES_PER_DAY } from '../sla-config/sla-defaults';
import { type BusinessSchedule } from '../sla-config/business-hours.calc';
import { User } from '../users/entities/user.entity';
import { Site } from '../sites/entities/site.entity';
import { buildMonthlyDashboardSheet } from './excel/monthly-dashboard.sheet';
import { buildDetailTicketSheet } from './excel/detail-ticket.sheet';
import {
    type CancelActorMeta,
    type SlaConfigSummaryInput,
    extractMonthlyPdfExceptions,
    summarizePrioritySla,
} from './utils/sla-report.util';
import { AgentPerformanceReport } from './generators/agent-performance.report';
import { TicketVolumeReport } from './generators/ticket-volume.report';
import { PDFGeneratorService } from './generators/pdf-generator.service';
import { SignoffLayout } from './generators/report-signoff';
import { CacheService } from '../../shared/core/cache';
import {
    EXCEL_COLORS,
    EXCEL_STYLES,
    MONTH_NAMES,
    createStyledWorkbook,
    drawCorporateExcelHeader,
    drawExecutiveKpiCards,
    drawExecutiveInsightsSection,
    applyHeaderStyle,
    applyRowStyle,
    setupFreezePanes,
    applyAutoFilter,
    autoFitColumns,
    getStatusColor,
    getPriorityColor,
    applyFullBorders,
} from './utils/excel-styles.util';
import { generateExecutiveInsights } from './utils/executive-insights.util';
import { ReportScope, applyTeamFilter, teamLabel } from './utils/report-team-scope.util';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { wibMonthRange } from '../../shared/core/utils/wib-date.util';
import { metricRate, reportMetricSql, summarizeAgentMetrics, rankAgents } from './utils/report-metrics.util';
import { fmtDate, fmtPeriod, fmtPct, fmtHours, fmtMinutes, REPORT_COHORT, DAILY_CREATED_LABEL, DAILY_DONE_LONG_LABEL } from './generators/report-pdf-canvas';

/** 1-based column of 'Kepatuhan SLA (%)' on the agent sheet; also the last column of its filter and borders. */
const AGENT_SHEET_SLA_COLUMN = 7;

@Injectable()
export class ReportsService {
    private readonly logger = new Logger(ReportsService.name);

    constructor(
        private readonly auditService: AuditService,
        @InjectRepository(Ticket)
        private ticketRepo: Repository<Ticket>,
        @InjectRepository(User)
        private userRepo: Repository<User>,
        private readonly agentPerformanceReport: AgentPerformanceReport,
        private readonly ticketVolumeReport: TicketVolumeReport,
        private readonly pdfGenerator: PDFGeneratorService,
        private readonly cacheService: CacheService,
        @Optional()
        private readonly slaConfigService?: SlaConfigService,
        @Optional()
        private readonly businessHoursService?: BusinessHoursService,
    ) { }

    private async loadMonthlySlaContext(tickets: readonly Ticket[]) {
        const defaultSchedule: BusinessSchedule = {
            workDays: [1, 2, 3, 4, 5],
            startTime: 480,
            endTime: 480 + WORK_MINUTES_PER_DAY,
            timezone: 'Asia/Jakarta',
            holidays: [],
        };
        const [slaConfigsRaw, bhConfig] = await Promise.all([
            this.slaConfigService?.findAll().catch(() => null) ?? Promise.resolve(null),
            this.businessHoursService?.getDefault().catch(() => null) ?? Promise.resolve(null),
        ]);
        const slaConfigs: SlaConfigSummaryInput[] = slaConfigsRaw && slaConfigsRaw.length > 0
            ? slaConfigsRaw
            : [...DEFAULT_SLA_CONFIGS];
        const schedule: BusinessSchedule = bhConfig
            ? {
                workDays: bhConfig.workDays,
                startTime: bhConfig.startTime,
                endTime: bhConfig.endTime,
                timezone: bhConfig.timezone || 'Asia/Jakarta',
                holidays: bhConfig.holidays ?? [],
            }
            : defaultSchedule;
        const workMinutesPerDay = schedule.endTime > schedule.startTime
            ? schedule.endTime - schedule.startTime
            : WORK_MINUTES_PER_DAY;
        const businessHoursByPriority = new Map<string, boolean>(
            slaConfigs.map((c) => [c.priority, c.businessHoursOnly !== false]),
        );
        const nonSlaIds = typeof (this.ticketRepo as any).manager?.query === 'function'
            ? await findNonSlaTicketIds((this.ticketRepo as any).manager, tickets)
            : new Set<string>();
        const cancelActors = await this.loadCancelActors(tickets);
        return { slaConfigs, schedule, workMinutesPerDay, businessHoursByPriority, nonSlaIds, cancelActors };
    }

    private async loadCancelActors(tickets: readonly Ticket[]): Promise<Map<string, CancelActorMeta>> {
        const result = new Map<string, CancelActorMeta>();
        const cancelledIds = tickets.filter((t) => t.status === 'CANCELLED').map((t) => t.id);
        const manager = (this.ticketRepo as any).manager;
        if (!cancelledIds.length || typeof manager?.createQueryBuilder !== 'function') return result;
        try {
            const rows: TicketMessage[] = await manager
                .createQueryBuilder(TicketMessage, 'msg')
                .where('msg."ticketId" IN (:...ids)', { ids: cancelledIds })
                .andWhere('msg."isSystemMessage" = true')
                .orderBy('msg."createdAt"', 'DESC')
                .getMany();
            for (const msg of rows) {
                if (result.has(msg.ticketId)) continue;
                const cancelledChange = msg.systemEvent?.changes?.some((c) => c.field === 'status' && c.to === 'CANCELLED');
                if (cancelledChange || msg.content?.includes('CANCELLED')) {
                    result.set(msg.ticketId, {
                        name: msg.systemEvent?.actor?.name ?? null,
                        at: msg.createdAt,
                    });
                }
            }
        } catch {
            // Non-fatal: falls back to ticket.updatedAt & user name in formatter.
        }
        return result;
    }

    private async fetchMonthTickets(startDate: Date, endDate: Date, scope: ReportScope): Promise<Ticket[]> {
        const qb = this.ticketRepo
            .createQueryBuilder('ticket')
            .leftJoinAndSelect('ticket.user', 'user')
            .leftJoinAndSelect('ticket.assignedTo', 'assignedTo')
            .where('ticket.createdAt BETWEEN :startDate AND :endDate', { startDate, endDate })
            .orderBy('ticket.createdAt', 'DESC');
        if (scope.siteId) {
            qb.andWhere('ticket.siteId = :siteId', { siteId: scope.siteId });
        }
        applyTeamFilter(qb, 'ticket', scope.team);
        return qb.getMany();
    }

    /**
     * OPTIMIZED: Get monthly stats using SQL aggregations with caching
     * Cache TTL: 5 minutes for monthly stats
     *
     * @param month - Month number (1-12)
     * @param year - Year (e.g., 2026)
     * @param scope - Optional site and team filters
     */
    async getMonthlyStats(month: number, year: number, scope: ReportScope = {}) {
        const { siteId, team } = scope;
        const cacheKey = `reports:monthly:v2:${year}-${month}:${siteId || 'all'}:${team || 'all'}`;

        return this.cacheService.getOrSet(cacheKey, async () => {
            const { startDate, endDate } = wibMonthRange(year, month);
            const asOf = new Date();
            const sql = reportMetricSql();

            // Single optimized query with SQL aggregations
            const qb = this.ticketRepo
                .createQueryBuilder('ticket')
                .select('COUNT(*)', 'totalTickets')
                .addSelect(`SUM(CASE WHEN ticket.status IN (${TICKET_DONE_STATUSES_SQL}) THEN 1 ELSE 0 END)`, 'resolvedTickets')
                .addSelect(`SUM(CASE WHEN ${sql.pending} THEN 1 ELSE 0 END)`, 'openTickets')
                .addSelect("SUM(CASE WHEN ticket.status = 'CANCELLED' THEN 1 ELSE 0 END)", 'cancelledTickets')
                .addSelect(`AVG((${sql.resolutionMinutes}) / 60)`, 'avgResolutionTimeHours')
                .where('ticket.createdAt BETWEEN :startDate AND :endDate', { startDate, endDate })
                .andWhere('ticket.createdAt <= :asOf', { asOf });

            if (siteId) {
                qb.andWhere('ticket.siteId = :siteId', { siteId });
            }
            applyTeamFilter(qb, 'ticket', team);

            const stats = await qb.getRawOne();

            const parsedHours = parseFloat(stats?.avgResolutionTimeHours);
            const avgResHours = Number.isFinite(parsedHours) ? parsedHours : null;
            const totalTickets = Number(stats?.totalTickets) || 0;
            const cancelledTickets = Number(stats?.cancelledTickets) || 0;
            const eligibleTickets = totalTickets - cancelledTickets;
            const resolvedTickets = Number(stats?.resolvedTickets) || 0;

            return {
                month,
                year,
                totalTickets, cancelledTickets, eligibleTickets, resolvedTickets,
                resolutionRate: metricRate(resolvedTickets, eligibleTickets),
                openTickets: parseInt(stats?.openTickets) || 0,
                avgResolutionTimeHours: avgResHours,
                asOf,
            };
        }, 300); // 5 minutes cache
    }

    /**
     * Generate Monthly Report Excel (Executive Dashboard + Ticket Details)
     */
    async generateExcelReport(res: Response, month: number, year: number, userId?: string, scope: ReportScope = {}) {
        const { startDate, endDate } = wibMonthRange(year, month);
        const monthName = MONTH_NAMES[month - 1] || `Bulan ${month}`;
        const asOf = new Date();

        const [tickets, stats] = await Promise.all([
            this.fetchMonthTickets(startDate, endDate, scope),
            this.getMonthlyStats(month, year, scope),
        ]);

        const byPriority: Record<string, number> = {};
        const byCategory: Record<string, number> = {};
        const byStatus: Record<string, number> = {};
        tickets.forEach((t) => {
            const p = t.priority || 'MEDIUM';
            const c = t.category || 'General';
            const s = t.status || 'OPEN';
            byPriority[p] = (byPriority[p] || 0) + 1;
            byCategory[c] = (byCategory[c] || 0) + 1;
            byStatus[s] = (byStatus[s] || 0) + 1;
        });

        const slaCtx = await this.loadMonthlySlaContext(tickets);
        const slaSummary = summarizePrioritySla(tickets, { asOf, nonSlaIds: slaCtx.nonSlaIds });

        const workbook = createStyledWorkbook();
        buildMonthlyDashboardSheet(workbook, {
            monthName,
            year,
            startDate,
            endDate,
            scopeLabel: await this.scopeLabel(scope, 'PT Santos Jaya Abadi — All Sites'),
            total: stats.totalTickets,
            resolved: stats.resolvedTickets,
            cancelled: stats.cancelledTickets,
            eligible: stats.eligibleTickets,
            open: stats.openTickets,
            resRate: stats.resolutionRate,
            avgHours: stats.avgResolutionTimeHours,
            byPriority,
            byCategory,
            byStatus,
            slaConfigs: slaCtx.slaConfigs,
            slaSummary,
            workMinutesPerDay: slaCtx.workMinutesPerDay,
        });

        buildDetailTicketSheet(workbook, {
            tickets,
            asOf,
            schedule: slaCtx.schedule,
            nonSlaIds: slaCtx.nonSlaIds,
            cancelActors: slaCtx.cancelActors,
            businessHoursByPriority: slaCtx.businessHoursByPriority,
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=monthly-report-${month}-${year}.xlsx`);

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_EXPORT,
                entityType: 'Report',
                entityId: `Monthly-Excel-${month}-${year}`,
                description: `Exported Monthly Report Excel ${month}-${year}`,
            });
        }

        await workbook.xlsx.write(res);
        res.end();
    }

    async getAgentPerformance(startDate: Date, endDate: Date, scope: ReportScope = {}) {
        return this.agentPerformanceReport.generate({ startDate, endDate }, scope);
    }

    /**
     * Get ticket volume report for a date range
     */
    async getTicketVolume(startDate: Date, endDate: Date, scope: ReportScope = {}) {
        return this.ticketVolumeReport.generate({ startDate, endDate }, scope);
    }

    /** Header label for exports: "<site name> (<code>) — <team>", never the raw site id. */
    async scopeLabel(scope: ReportScope, allSitesLabel = 'Semua Site'): Promise<string> {
        let siteLabel = allSitesLabel;
        if (scope.siteId) {
            const site = await this.ticketRepo.manager.findOne(Site, { where: { id: scope.siteId }, select: ['id', 'code', 'name'] });
            siteLabel = site ? `${site.name} (${site.code})` : 'Site tidak dikenal';
        }
        return `${siteLabel} — ${teamLabel(scope.team)}`;
    }

    /**
     * Generate Agent Performance PDF
     */
    async generateAgentPerformancePDF(res: Response, startDate: Date, endDate: Date, userId?: string, scope: ReportScope = {}, signoff?: SignoffLayout) {
        const report = await this.agentPerformanceReport.generate({ startDate, endDate }, scope);
        const categoryLabel = teamLabel(scope.team);

        await this.pdfGenerator.generateAgentPerformancePDF(res, report.data, {
            title: 'Laporan Kinerja Teknisi (Agent Performance)',
            dateRange: { startDate, endDate },
            siteName: await this.scopeLabel(scope),
            signoff,
        });

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_GENERATE,
                entityType: 'Report',
                entityId: 'AgentPerformance-PDF',
                description: `Generated Agent Performance PDF Report (${categoryLabel})`,
            });
        }
    }

    /**
     * Generate PDF for Ticket Volume
     */
    async generateTicketVolumePDF(res: Response, startDate: Date, endDate: Date, userId?: string, scope: ReportScope = {}, signoff?: SignoffLayout) {
        const report = await this.ticketVolumeReport.generate({ startDate, endDate }, scope);
        await this.pdfGenerator.generateTicketVolumePDF(res, report.data, {
            title: 'Laporan Volume & Distribusi Tiket',
            dateRange: { startDate, endDate },
            siteName: await this.scopeLabel(scope),
            signoff,
        });

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_GENERATE,
                entityType: 'Report',
                entityId: 'TicketVolume-PDF',
                description: `Generated Ticket Volume PDF Report (${teamLabel(scope.team)})`,
            });
        }
    }

    /**
     * Generate Monthly Summary PDF
     */
    async generateMonthlySummaryPDF(res: Response, month: number, year: number, userId?: string, scope: ReportScope = {}, signoff?: SignoffLayout) {
        const { startDate, endDate } = wibMonthRange(year, month);
        const asOf = new Date();
        const [stats, tickets] = await Promise.all([
            this.getMonthlyStats(month, year, scope),
            this.fetchMonthTickets(startDate, endDate, scope),
        ]);
        const slaCtx = await this.loadMonthlySlaContext(tickets);
        const slaSummary = summarizePrioritySla(tickets, { asOf, nonSlaIds: slaCtx.nonSlaIds });
        const exceptions = extractMonthlyPdfExceptions(tickets, {
            asOf,
            schedule: slaCtx.schedule,
            nonSlaIds: slaCtx.nonSlaIds,
            cancelActors: slaCtx.cancelActors,
            businessHoursByPriority: slaCtx.businessHoursByPriority,
        });
        const monthName = MONTH_NAMES[month - 1] || `Bulan ${month}`;

        await this.pdfGenerator.generateMonthlySummaryPDF(res, {
            ...stats,
            slaConfigs: slaCtx.slaConfigs,
            slaSummary,
            breachedTickets: exceptions.breached,
            cancelledDetails: exceptions.cancelled,
        }, {
            title: 'Laporan Ringkasan Bulanan (Monthly Summary)',
            subtitle: `${monthName} ${year}`,
            siteName: await this.scopeLabel(scope, 'Seluruh Site PT Santos Jaya Abadi'),
            signoff,
        });

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_GENERATE,
                entityType: 'Report',
                entityId: `Monthly-PDF-${month}-${year}`,
                description: `Generated Monthly Summary PDF Report ${month}-${year}`,
            });
        }
    }

    /**
     * Generate Custom Date Range Comprehensive Excel Report
     * Executive Dashboard + Multi-Sheet Breakdown
     */
    async generateCustomRangeExcel(res: Response, startDate: Date, endDate: Date, userId?: string, scope: ReportScope = {}) {
        const [performanceReport, volumeReport] = await Promise.all([
            this.agentPerformanceReport.generate({ startDate, endDate }, scope),
            this.ticketVolumeReport.generate({ startDate, endDate }, scope),
        ]);

        const workbook = createStyledWorkbook();
        const periodText = `${fmtPeriod({ startDate, endDate })} · ${REPORT_COHORT}`;

        const totalCreated = volumeReport.data.summary.totalCreated || 0;
        const totalResolved = volumeReport.data.summary.totalResolved || 0;
        const totalPending = volumeReport.data.summary.totalPending || 0;
        const avgPerDay = volumeReport.data.summary.avgPerDay || 0;
        const resRate = volumeReport.data.summary.resolutionRate;
        const totalAgents = performanceReport.data.length;
        const agentSummary = summarizeAgentMetrics(performanceReport.data);
        const avgSLA = agentSummary.slaComplianceRate;
        const bestAgent = agentSummary.topAgent;

        // ══════════════════════════════════════════════════════════
        // SHEET 1: EXECUTIVE DASHBOARD
        // ══════════════════════════════════════════════════════════
        const dashSheet = workbook.addWorksheet('Executive Dashboard');

        let curRow = drawCorporateExcelHeader(
            dashSheet,
            'LAPORAN KOMPREHENSIF LAYANAN IT (COMPREHENSIVE REPORT)',
            periodText,
            await this.scopeLabel(scope, 'PT Santos Jaya Abadi — All Sites'),
            'F'
        );

        curRow = drawExecutiveKpiCards(
            dashSheet,
            curRow,
            [
                { label: 'Total Tiket Masuk', value: totalCreated.toLocaleString('id-ID'), subtext: `Rata-rata: ${avgPerDay.toFixed(1)}/hari` },
                { label: 'Tiket Terselesaikan', value: totalResolved.toLocaleString('id-ID'), subtext: `${fmtPct(resRate)} Tingkat Resolusi` },
                { label: 'Kepatuhan SLA', value: fmtPct(avgSLA), subtext: `${agentSummary.slaCompliant}/${agentSummary.slaEvaluated} dievaluasi` },
            ],
            [['A', 'B'], ['C', 'D'], ['E', 'F']]
        );

        const insights = generateExecutiveInsights({
            periodLabel: periodText,
            totalTickets: totalCreated,
            resolvedTickets: totalResolved,
            openTickets: totalPending,
            resolutionRate: resRate,
            slaComplianceRate: avgSLA,
            byPriority: volumeReport.data.byPriority,
            byCategory: volumeReport.data.byCategory,
            topPerformer: bestAgent ? { name: bestAgent.agentName, resolutionRate: bestAgent.resolutionRate, count: bestAgent.totalResolved } : undefined,
            agentCount: totalAgents,
        });

        curRow = drawExecutiveInsightsSection(dashSheet, curRow, insights, 'F');

        // Metric Summary Table
        dashSheet.mergeCells(`A${curRow}:F${curRow}`);
        const mHead = dashSheet.getCell(`A${curRow}`);
        mHead.value = 'IKHTISAR PARAMETER OPERASIONAL';
        Object.assign(mHead, { style: EXCEL_STYLES.sectionHeader });
        dashSheet.getRow(curRow).height = 22;
        curRow++;

        const dashRows: Array<[string, string | number, string]> = [
            ['Rentang Periode Laporan', periodText, 'Periode tanggal yang dievaluasi'],
            ['Total Tiket Masuk (Created)', totalCreated, 'Jumlah total tiket yang terbuat pada periode'],
            ['Dibatalkan', volumeReport.data.summary.totalCancelled, 'Tidak masuk denominator penyelesaian'],
            ['Tiket tidak dibatalkan', volumeReport.data.summary.totalEligible, 'Total dikurangi pembatalan'],
            ['Total Tiket Selesai (Resolved)', totalResolved, 'Jumlah tiket yang berhasil diselesaikan'],
            ['Tiket Masih Pending / Berjalan', totalPending, 'Tiket aktif yang belum terselesaikan'],
            ['Rata-rata Tiket Per Hari', `${avgPerDay.toFixed(1)} tiket/hari`, 'Rata-rata volume harian'],
            ['Hari Puncak (Peak Volume)', `${volumeReport.data.summary.peakCount || 0} tiket (${volumeReport.data.summary.peakDay || '—'})`, 'Volume harian tertinggi tercatat'],
            ['Total Teknisi yang Dievaluasi', `${totalAgents} teknisi`, 'Jumlah teknisi dengan penugasan'],
            ['Kepatuhan SLA Tim', fmtPct(avgSLA), `${agentSummary.slaCompliant}/${agentSummary.slaEvaluated} dievaluasi; ${agentSummary.slaBreached} melanggar`],
        ];

        dashSheet.getRow(curRow).values = ['Parameter Metrik', 'Nilai Realisasi', 'Keterangan'];
        dashSheet.getRow(curRow).height = 22;
        ['A', 'B', 'C'].forEach(c => Object.assign(dashSheet.getCell(`${c}${curRow}`), { style: EXCEL_STYLES.header }));
        dashSheet.mergeCells(`C${curRow}:F${curRow}`);
        curRow++;

        dashRows.forEach((r, idx) => {
            const rNum = curRow;
            dashSheet.getCell(`A${rNum}`).value = r[0];
            dashSheet.getCell(`B${rNum}`).value = r[1];
            dashSheet.getCell(`C${rNum}`).value = r[2];

            Object.assign(dashSheet.getCell(`A${rNum}`), { style: EXCEL_STYLES.metricLabel });
            Object.assign(dashSheet.getCell(`B${rNum}`), { style: EXCEL_STYLES.cellCenter });
            Object.assign(dashSheet.getCell(`C${rNum}`), { style: EXCEL_STYLES.cell });

            dashSheet.mergeCells(`C${rNum}:F${rNum}`);
            dashSheet.getRow(rNum).height = 20;

            if (idx % 2 === 0) {
                dashSheet.getCell(`A${rNum}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
                dashSheet.getCell(`B${rNum}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
                dashSheet.getCell(`C${rNum}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.altRow } };
            }
            curRow++;
        });

        dashSheet.columns = [
            { width: 30 },
            { width: 22 },
            { width: 22 },
            { width: 22 },
            { width: 22 },
            { width: 22 },
        ];

        // ══════════════════════════════════════════════════════════
        // SHEET 2: AGENT PERFORMANCE
        // ══════════════════════════════════════════════════════════
        const agentSheet = workbook.addWorksheet('Kinerja Teknisi');
        agentSheet.columns = [
            { header: 'Nama Teknisi', key: 'agentName', width: 26 },
            { header: 'Tugas', key: 'totalAssigned', width: 12 },
            { header: 'Diselesaikan', key: 'totalResolved', width: 14 },
            { header: 'Tingkat Resolusi (%)', key: 'resolutionRate', width: 20 },
            { header: 'Avg Respon', key: 'avgResponseTimeMinutes', width: 16 },
            { header: 'Avg Resolusi', key: 'avgResolutionTimeMinutes', width: 16 },
            { header: 'Kepatuhan SLA (%)', key: 'slaComplianceRate', width: 18 },
        ];

        applyHeaderStyle(agentSheet, 1);
        setupFreezePanes(agentSheet, 1);

        rankAgents(performanceReport.data).forEach((agent, idx) => {
            const row = agentSheet.addRow({
                agentName: agent.agentName,
                totalAssigned: agent.totalAssigned || 0,
                totalResolved: agent.totalResolved || 0,
                resolutionRate: fmtPct(agent.resolutionRate),
                avgResponseTimeMinutes: fmtMinutes(agent.avgResponseTimeMinutes),
                avgResolutionTimeMinutes: fmtMinutes(agent.avgResolutionTimeMinutes),
                slaComplianceRate: fmtPct(agent.slaComplianceRate),
            });

            applyRowStyle(row, idx);

            // SLA not evaluated (null) stays uncoloured: no data is not a failure.
            if (agent.slaComplianceRate != null) {
                const slaCell = row.getCell(AGENT_SHEET_SLA_COLUMN);
                const slaColor = agent.slaComplianceRate >= 90 ? EXCEL_COLORS.positive : agent.slaComplianceRate >= 70 ? EXCEL_COLORS.caution : EXCEL_COLORS.critical;
                slaCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: slaColor } };
            }
        });

        if (performanceReport.data.length > 0) {
            applyAutoFilter(agentSheet, 'A', 1, 'G', performanceReport.data.length + 1);
            applyFullBorders(agentSheet, 1, performanceReport.data.length + 1, AGENT_SHEET_SLA_COLUMN);
        }
        autoFitColumns(agentSheet, 14, 35);

        // ══════════════════════════════════════════════════════════
        // SHEET 3: DAILY VOLUME
        // ══════════════════════════════════════════════════════════
        const dailySheet = workbook.addWorksheet('Volume Harian');
        dailySheet.columns = [
            { header: 'Tanggal', key: 'date', width: 16 },
            { header: DAILY_CREATED_LABEL, key: 'created', width: 15 },
            { header: DAILY_DONE_LONG_LABEL, key: 'resolved', width: 24 },
            { header: 'Tiket Pending', key: 'pending', width: 15 },
        ];
        applyHeaderStyle(dailySheet, 1);
        setupFreezePanes(dailySheet, 1);

        volumeReport.data.daily.forEach((day, idx) => {
            const row = dailySheet.addRow(day);
            applyRowStyle(row, idx);

            row.getCell(2).font = { name: 'Calibri', size: 10, color: { argb: EXCEL_COLORS.neutral } };
            row.getCell(3).font = { name: 'Calibri', size: 10, color: { argb: EXCEL_COLORS.positive } };
            row.getCell(4).font = { name: 'Calibri', size: 10, color: { argb: EXCEL_COLORS.caution } };
        });

        if (volumeReport.data.daily.length > 0) {
            applyAutoFilter(dailySheet, 'A', 1, 'D', volumeReport.data.daily.length + 1);
            applyFullBorders(dailySheet, 1, volumeReport.data.daily.length + 1, 4);
        }
        autoFitColumns(dailySheet, 14, 25);

        // ══════════════════════════════════════════════════════════
        // SHEET 4: BY PRIORITY
        // ══════════════════════════════════════════════════════════
        const prioritySheet = workbook.addWorksheet('Distribusi Prioritas');
        prioritySheet.columns = [
            { header: 'Tingkat Prioritas', key: 'priority', width: 22 },
            { header: 'Jumlah Tiket', key: 'count', width: 16 },
            { header: 'Persentase (%)', key: 'percentage', width: 16 },
        ];
        applyHeaderStyle(prioritySheet, 1);
        setupFreezePanes(prioritySheet, 1);

        const totalPriTickets = Object.values(volumeReport.data.byPriority).reduce((a, b) => a + b, 0);
        let pIdx = 0;
        for (const [priority, count] of Object.entries(volumeReport.data.byPriority)) {
            const percentage = totalPriTickets > 0 ? ((count / totalPriTickets) * 100).toFixed(1) : '0';
            const row = prioritySheet.addRow({ priority, count, percentage: `${percentage}%` });
            applyRowStyle(row, pIdx++);
            row.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: getPriorityColor(priority) };
        }

        const priKeysCount = Object.keys(volumeReport.data.byPriority).length;
        if (priKeysCount > 0) {
            applyAutoFilter(prioritySheet, 'A', 1, 'C', priKeysCount + 1);
            applyFullBorders(prioritySheet, 1, priKeysCount + 1, 3);
        }
        autoFitColumns(prioritySheet, 16, 28);

        // ══════════════════════════════════════════════════════════
        // SHEET 5: BY CATEGORY
        // ══════════════════════════════════════════════════════════
        const categorySheet = workbook.addWorksheet('Distribusi Kategori');
        categorySheet.columns = [
            { header: 'Nama Kategori', key: 'category', width: 26 },
            { header: 'Jumlah Tiket', key: 'count', width: 16 },
            { header: 'Persentase (%)', key: 'percentage', width: 16 },
        ];
        applyHeaderStyle(categorySheet, 1);
        setupFreezePanes(categorySheet, 1);

        const totalCategoryTickets = Object.values(volumeReport.data.byCategory).reduce((a, b) => a + b, 0);
        let cIdx = 0;
        for (const [category, count] of Object.entries(volumeReport.data.byCategory)) {
            const percentage = totalCategoryTickets > 0 ? ((count / totalCategoryTickets) * 100).toFixed(1) : '0';
            const row = categorySheet.addRow({ category, count, percentage: `${percentage}%` });
            applyRowStyle(row, cIdx++);
        }

        const catKeysCount = Object.keys(volumeReport.data.byCategory).length;
        if (catKeysCount > 0) {
            applyAutoFilter(categorySheet, 'A', 1, 'C', catKeysCount + 1);
            applyFullBorders(categorySheet, 1, catKeysCount + 1, 3);
        }
        autoFitColumns(categorySheet, 16, 32);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=custom-report-${startDate.toISOString().split('T')[0]}-to-${endDate.toISOString().split('T')[0]}.xlsx`);

        if (userId) {
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_EXPORT,
                entityType: 'Report',
                entityId: `CustomRange-Excel`,
                description: `Exported Custom Range Comprehensive Excel Report`,
            });
        }

        await workbook.xlsx.write(res);
        res.end();
    }
}

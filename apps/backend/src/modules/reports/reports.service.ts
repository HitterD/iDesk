import { unsubmittedDraftSql } from '../ticketing/utils/draft-visibility.util';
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
import { MONTH_NAMES } from './utils/excel-styles.util';
import { ReportScope, applyTeamFilter, teamLabel } from './utils/report-team-scope.util';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { wibMonthRange } from '../../shared/core/utils/wib-date.util';
import { metricRate, reportMetricSql } from './utils/report-metrics.util';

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

    async loadMonthlySlaContext(tickets: readonly Ticket[]) {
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
            .addSelect('ticket.resolutionNote')
            .leftJoinAndSelect('ticket.user', 'user')
            .leftJoinAndSelect('ticket.assignedTo', 'assignedTo')
            .where('ticket.createdAt BETWEEN :startDate AND :endDate', { startDate, endDate })
            .orderBy('ticket.createdAt', 'DESC');
        if (scope.siteId) {
            qb.andWhere('ticket.siteId = :siteId', { siteId: scope.siteId });
        }
        applyTeamFilter(qb, 'ticket', scope.team);
        // A request its requester has not submitted is not reported (managers may not see it either).
        qb.andWhere(`NOT ${unsubmittedDraftSql('ticket')}`);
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
        const cacheKey = `reports:monthly:v3:${year}-${month}:${siteId || 'all'}:${team || 'all'}`;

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
                .andWhere('ticket.createdAt <= :asOf', { asOf })
                .andWhere(`NOT ${unsubmittedDraftSql('ticket')}`);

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
}

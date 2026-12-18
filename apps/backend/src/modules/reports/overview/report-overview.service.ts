import { Injectable } from '@nestjs/common';
import { Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { AgentRating } from '../../ticketing/entities/agent-rating.entity';
import { CacheService } from '../../../shared/core/cache';
import { ReportsService } from '../reports.service';
import { PDFGeneratorService } from '../generators/pdf-generator.service';
import { SignoffLayout } from '../generators/report-signoff';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { buildOverviewWorkbook, overviewWorkbookFilename } from './report-overview.excel';
import { ReportScope, applyTeamFilter } from '../utils/report-team-scope.util';
import { buildReportOverview, type OverviewRating } from './report-overview.builder';
import { resolveOverviewPeriods } from './report-overview.period';
import type { ReportOverview } from './report-overview.types';

/** The overview is rebuilt at most this often per period and scope. */
const OVERVIEW_CACHE_SECONDS = 60;

@Injectable()
export class ReportOverviewService {
    constructor(
        @InjectRepository(Ticket) private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(AgentRating) private readonly ratingRepo: Repository<AgentRating>,
        private readonly reportsService: ReportsService,
        private readonly cacheService: CacheService,
        private readonly pdfGenerator: PDFGeneratorService,
        private readonly auditService: AuditService,
    ) { }

    async exportSummaryPdf(res: Response, startDate: string, endDate: string, scope: ReportScope, userId?: string, signoff?: SignoffLayout): Promise<void> {
        const overview = await this.getExportData(startDate, endDate, scope);
        await this.pdfGenerator.generateOverviewSummaryPDF(res, overview, { title: 'Laporan Layanan TI', signoff });
        this.audit(userId, 'Summary-PDF', `Unduh PDF Laporan Layanan TI ${overview.period.label} (${overview.scopeLabel})`);
    }

    async exportAgentsPdf(res: Response, startDate: string, endDate: string, scope: ReportScope, userId?: string, signoff?: SignoffLayout): Promise<void> {
        const overview = await this.getExportData(startDate, endDate, scope);
        await this.pdfGenerator.generateOverviewAgentsPDF(res, overview, { title: 'Laporan Kinerja Teknisi', signoff });
        this.audit(userId, 'Agents-PDF', `Unduh PDF Kinerja Teknisi ${overview.period.label} (${overview.scopeLabel})`);
    }

    async exportExcel(res: Response, startDate: string, endDate: string, scope: ReportScope, userId?: string): Promise<void> {
        const overview = await this.getExportData(startDate, endDate, scope, true);
        const workbook = buildOverviewWorkbook(overview);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=${overviewWorkbookFilename(overview)}`);
        this.audit(userId, 'Excel', `Unduh Excel Laporan Layanan TI ${overview.period.label} (${overview.scopeLabel})`);
        await workbook.xlsx.write(res);
        res.end();
    }

    private audit(userId: string | undefined, kind: string, description: string): void {
        if (!userId) return;
        this.auditService.logAsync({ userId, action: AuditAction.REPORT_EXPORT, entityType: 'Report', entityId: `Overview-${kind}`, description });
    }

    /** What the Reports page shows. */
    async getOverview(startDate: string, endDate: string, scope: ReportScope = {}): Promise<ReportOverview> {
        const key = `reports:overview:v1:${startDate}:${endDate}:${scope.siteId || 'all'}:${scope.team || 'all'}`;
        return this.cacheService.getOrSet(key, () => this.build(startDate, endDate, scope), OVERVIEW_CACHE_SECONDS);
    }

    /** The same report for a PDF or workbook: every breached ticket and, on request, every ticket. Built fresh, never cached. */
    getExportData(startDate: string, endDate: string, scope: ReportScope = {}, includeTickets = false): Promise<ReportOverview> {
        return this.build(startDate, endDate, scope, { attentionLimit: Number.POSITIVE_INFINITY, includeTickets });
    }

    private async build(startDate: string, endDate: string, scope: ReportScope, options: { attentionLimit?: number; includeTickets?: boolean } = {}): Promise<ReportOverview> {
        const asOf = new Date();
        const { period, previous } = resolveOverviewPeriods(startDate, endDate, asOf);
        const [tickets, previousTickets, scopeLabel] = await Promise.all([
            this.fetchTickets(period.start, period.end, asOf, scope),
            this.fetchTickets(previous.start, previous.end, asOf, scope),
            this.reportsService.scopeLabel(scope),
        ]);
        const ctx = await this.reportsService.loadMonthlySlaContext([...tickets, ...previousTickets]);
        const ratings = await this.fetchRatings(tickets.map((t) => t.id));
        return buildReportOverview({
            tickets,
            previousTickets,
            ratings,
            period,
            previousPeriod: previous,
            scope,
            scopeLabel,
            asOf,
            schedule: ctx.schedule,
            businessHoursByPriority: ctx.businessHoursByPriority,
            nonSlaIds: ctx.nonSlaIds,
        }, options);
    }

    private fetchTickets(start: Date, end: Date, asOf: Date, scope: ReportScope): Promise<Ticket[]> {
        const qb = this.ticketRepo.createQueryBuilder('ticket')
            .leftJoinAndSelect('ticket.user', 'user')
            .leftJoinAndSelect('user.department', 'department')
            .leftJoinAndSelect('ticket.assignedTo', 'assignedTo')
            .leftJoinAndSelect('ticket.site', 'site')
            .where('ticket.createdAt BETWEEN :start AND :end', { start, end })
            .andWhere('ticket.createdAt <= :asOf', { asOf })
            .orderBy('ticket.createdAt', 'ASC');
        if (scope.siteId) qb.andWhere('ticket.siteId = :siteId', { siteId: scope.siteId });
        applyTeamFilter(qb, 'ticket', scope.team);
        return qb.getMany();
    }

    private async fetchRatings(ticketIds: string[]): Promise<OverviewRating[]> {
        if (!ticketIds.length) return [];
        const rows: OverviewRating[] = [];
        // Chunk so a year-long report does not build one huge IN list.
        for (let i = 0; i < ticketIds.length; i += 1000) {
            const chunk = await this.ratingRepo.find({
                where: { ticketId: In(ticketIds.slice(i, i + 1000)) },
                select: ['ticketId', 'agentId', 'rating'],
            });
            rows.push(...chunk.map((r) => ({ ticketId: r.ticketId, agentId: r.agentId, rating: Number(r.rating) })));
        }
        return rows;
    }
}

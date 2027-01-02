import { SUBMITTED_ONLY, unsubmittedDraftSql } from '../ticketing/utils/draft-visibility.util';
import { Injectable } from '@nestjs/common';
import { wibDateSql, wibEndOfDate, wibStartOfDate, wibStartOfToday } from '../../shared/core/utils/wib-date.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In, MoreThanOrEqual } from 'typeorm';
import { Ticket, TicketStatus, TicketPriority, TICKET_DONE_STATUSES } from '../ticketing/entities/ticket.entity';
import { User } from '../users/entities/user.entity';
import { Site } from '../sites/entities/site.entity';
import { ReportQueryDto, ReportType, ReportPeriod, ManagerReportSection } from './dto';
import { SiteActor, resolveSiteScope } from '../../shared/core/utils/site-scope.util';
import { ReportTeam, applyTeamFilter, rolesForTeam, teamLabel, teamWhere } from '../reports/utils/report-team-scope.util';
import { findNonSlaTicketIds, isNonSlaTicketType } from '../ticketing/utils/non-sla-ticket.util';

const MS_PER_DAY = 86_400_000;
const MONTH_LOOKBACK_DAYS = 30;
/** A report table, not an export: newest critical tickets only. */
const MAX_CRITICAL_ROWS = 200;

interface TicketStats {
    total: number;
    byPriority: Record<string, number>;
    byStatus: Record<string, number>;
    byCategory: Record<string, number>;
    created: number;
    resolved: number;
}

interface AgentPerformance {
    agentId: string;
    agentName: string;
    siteCode: string;
    totalAssigned: number;
    resolved: number;
    avgResolutionHours: number;
    slaCompliance: number;
}

interface SlaMetrics {
    totalTickets: number;
    onTime: number;
    breached: number;
    complianceRate: number;
    avgResponseTimeMinutes: number;
    avgResolutionTimeHours: number;
}

export interface TrendPoint {
    date: string; // YYYY-MM-DD
    created: number;
    resolved: number;
}

export interface CriticalTicketRow {
    id: string;
    ticketNumber: string | null;
    title: string;
    status: string;
    createdAt: Date;
    assignedToName: string | null;
}

export interface ManagerReport {
    reportType: ReportType;
    period: string;
    generatedAt: Date;
    sites: string[];
    /** Team label the report covers ('Semua Tim' when unscoped). */
    team: string;
    sections: ManagerReportSection[];
    ticketStats?: TicketStats;
    agentPerformance?: AgentPerformance[];
    slaMetrics?: SlaMetrics;
    trends?: TrendPoint[];
    criticalTickets?: CriticalTicketRow[];
    summary?: {
        totalTickets: number;
        resolvedTickets: number;
        slaComplianceRate: number;
        siteCount: number;
        agentCount: number;
    };
    siteComparison?: Array<{
        siteCode: string;
        siteName: string;
        ticketStats: TicketStats;
        slaMetrics: SlaMetrics;
    }>;
}

/** A draft its requester has not submitted is not reported (and managers may not see it). */
const SUBMITTED_SQL = `NOT ${unsubmittedDraftSql('t')}`;

@Injectable()
export class ManagerReportsService {
    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(Site)
        private readonly siteRepo: Repository<Site>,
    ) { }

    async generateReport(query: ReportQueryDto & { sections?: ManagerReportSection[] }, actor: SiteActor): Promise<ManagerReport> {
        const { startDate, endDate } = this.getDateRange(query);

        // Q5: MANAGER/ADMIN cross-site (lihat CROSS_SITE_ROLES di site-scope.util).
        // resolveSiteScope() dipakai agar jalurnya seragam dengan modul lain; untuk
        // role site-locked scope ini membatasi ke sitenya masing-masing (fail-closed).
        const scope = resolveSiteScope(actor);

        const sites =
            scope.mode === 'site'
                ? await this.siteRepo.find({ where: { id: scope.siteId } })
                : query.siteIds?.length
                    ? await this.siteRepo.find({ where: { id: In(query.siteIds) } })
                    : await this.siteRepo.find({ where: { isActive: true } });

        const siteIds = sites.map(s => s.id);
        const requestedSections = query.sections;
        const team = query.team;

        const wantSummary = !requestedSections || requestedSections.includes('summary');
        const wantTickets = (requestedSections?.includes('tickets') ?? true) || wantSummary; // Q8: butuh data utk summary
        const wantSla = (requestedSections?.includes('sla') ?? true) || wantSummary;
        const wantAgents = requestedSections?.includes('agents') ?? true;
        const wantTrends = requestedSections?.includes('trends') ?? false;
        const wantCritical = requestedSections?.includes('critical') ?? false;

        const report: ManagerReport = {
            reportType: query.reportType || ReportType.CONSOLIDATED,
            period: `${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`,
            generatedAt: new Date(),
            sites: sites.map(s => s.code),
            team: teamLabel(team),
            sections: requestedSections ?? ['summary', 'tickets', 'sla'],
        };

        // Jalankan section yang dibutuhkan secara paralel (Q15 — hindari serial round-trip).
        const [ticketStats, agentPerformance, slaMetrics, trends, criticalTickets] = await Promise.all([
            wantTickets ? this.getTicketStats(siteIds, startDate, endDate, team) : Promise.resolve(undefined),
            wantAgents ? this.getAgentPerformance(siteIds, startDate, endDate, team) : Promise.resolve(undefined),
            wantSla ? this.getSlaMetrics(siteIds, startDate, endDate, team) : Promise.resolve(undefined),
            wantTrends ? this.getTrendsForRange(siteIds, startDate, endDate, team) : Promise.resolve(undefined),
            wantCritical ? this.getCriticalTickets(siteIds, startDate, endDate, team) : Promise.resolve(undefined),
        ]);

        if (wantTickets && ticketStats) report.ticketStats = ticketStats;
        if (wantAgents && agentPerformance) report.agentPerformance = agentPerformance;
        if (wantSla && slaMetrics) report.slaMetrics = slaMetrics;
        if (wantTrends && trends) report.trends = trends;
        if (wantCritical && criticalTickets) report.criticalTickets = criticalTickets;

        // Ringkasan turunan (Q8): nol query tambahan.
        if (wantSummary) {
            report.summary = {
                totalTickets: report.ticketStats?.total ?? 0,
                resolvedTickets: report.ticketStats?.resolved ?? report.slaMetrics?.totalTickets ?? 0,
                slaComplianceRate: report.slaMetrics?.complianceRate ?? 100,
                siteCount: sites.length,
                agentCount: report.agentPerformance?.length ?? 0,
            };
        }

        // Per-site comparison jika diminta
        if (query.reportType === ReportType.COMPARISON || query.reportType === ReportType.PER_SITE) {
            report.siteComparison = await this.getSiteComparison(sites, startDate, endDate, team);
        }

        return report;
    }

    private getDateRange(query: ReportQueryDto): { startDate: Date; endDate: Date } {
        // Whole WIB days: the process clock is UTC, so setHours() would cut at 07:00 WIB.
        if (query.startDate && query.endDate) {
            return { startDate: wibStartOfDate(query.startDate), endDate: wibEndOfDate(query.endDate) };
        }

        const today = wibStartOfToday();
        const endDate = new Date(today.getTime() + MS_PER_DAY - 1);
        let startDate: Date;
        switch (query.period) {
            case ReportPeriod.DAILY:
                startDate = new Date(today.getTime() - MS_PER_DAY);
                break;
            case ReportPeriod.WEEKLY:
                startDate = new Date(today.getTime() - 7 * MS_PER_DAY);
                break;
            case ReportPeriod.MONTHLY:
            default:
                startDate = new Date(today.getTime() - MONTH_LOOKBACK_DAYS * MS_PER_DAY);
                break;
        }

        return { startDate, endDate };
    }

    private async getTicketStats(siteIds: string[], startDate: Date, endDate: Date, team?: ReportTeam): Promise<TicketStats> {
        const whereClause = {
            id: SUBMITTED_ONLY,
            ...(siteIds.length ? { siteId: In(siteIds) } : {}),
            ...teamWhere(team),
            createdAt: Between(startDate, endDate),
        };

        // Total tickets in period
        const tickets = await this.ticketRepo.find({ where: whereClause });

        // By priority
        const byPriority: Record<string, number> = {};
        Object.values(TicketPriority).forEach(p => byPriority[p] = 0);
        tickets.forEach(t => byPriority[t.priority] = (byPriority[t.priority] || 0) + 1);

        // By status
        const byStatus: Record<string, number> = {};
        Object.values(TicketStatus).forEach(s => byStatus[s] = 0);
        tickets.forEach(t => byStatus[t.status] = (byStatus[t.status] || 0) + 1);

        // By category
        const byCategory: Record<string, number> = {};
        tickets.forEach(t => {
            const cat = t.category || 'GENERAL';
            byCategory[cat] = (byCategory[cat] || 0) + 1;
        });

        // Resolved in period
        const resolved = await this.ticketRepo.count({
            where: {
                id: SUBMITTED_ONLY,
                ...(siteIds.length ? { siteId: In(siteIds) } : {}),
                ...teamWhere(team),
                resolvedAt: Between(startDate, endDate),
            },
        });

        return {
            total: tickets.length,
            byPriority,
            byStatus,
            byCategory,
            created: tickets.length,
            resolved,
        };
    }

    private async getAgentPerformance(siteIds: string[], startDate: Date, endDate: Date, team?: ReportTeam): Promise<AgentPerformance[]> {
        // Every agent role of the team (previously only plain AGENT was counted).
        const agents = await this.userRepo.find({
            where: {
                role: In([...rolesForTeam(team)]),
                isActive: true,
                ...(siteIds.length ? { siteId: In(siteIds) } : {}),
            },
            relations: ['site'],
        });

        if (agents.length === 0) {
            return [];
        }

        const agentIds = agents.map(a => a.id);

        // One grouped count for "assigned in period" instead of one query per agent.
        // Cancelled tickets are not work, and only the selected sites' tickets count.
        const assignedQb = this.ticketRepo.createQueryBuilder('t')
            .select('t.assignedToId', 'agentId')
            .addSelect('COUNT(*)', 'count')
            .where('t.assignedToId IN (:...agentIds)', { agentIds })
            .andWhere(SUBMITTED_SQL)
            .andWhere('t.createdAt BETWEEN :startDate AND :endDate', { startDate, endDate })
            .andWhere(`t.status <> '${TicketStatus.CANCELLED}'`);
        if (siteIds.length) assignedQb.andWhere('t.siteId IN (:...siteIds)', { siteIds });
        const assignedRows = await assignedQb
            .groupBy('t.assignedToId')
            .getRawMany<{ agentId: string; count: string }>();
        const totalAssignedByAgent = new Map(assignedRows.map(r => [r.agentId, Number(r.count)]));

        // One fetch for every resolved ticket in the period instead of one per agent,
        // from the same sites so "assigned" and "resolved" describe the same work.
        const resolvedTickets = await this.ticketRepo.find({
            where: {
                assignedToId: In(agentIds),
                resolvedAt: Between(startDate, endDate),
                ...(siteIds.length ? { siteId: In(siteIds) } : {}),
            },
        });
        const nonSlaIds = await findNonSlaTicketIds(this.ticketRepo.manager, resolvedTickets);
        const resolvedByAgent = new Map<string, typeof resolvedTickets>();
        for (const ticket of resolvedTickets) {
            const agentId = ticket.assignedToId as string;
            const list = resolvedByAgent.get(agentId) ?? [];
            list.push(ticket);
            resolvedByAgent.set(agentId, list);
        }

        const performances: AgentPerformance[] = [];

        for (const agent of agents) {
            const totalAssigned = totalAssignedByAgent.get(agent.id) ?? 0;
            const agentResolvedTickets = resolvedByAgent.get(agent.id) ?? [];
            const resolved = agentResolvedTickets.length;

            let avgResolutionHours = 0;
            if (agentResolvedTickets.length > 0) {
                const totalHours = agentResolvedTickets.reduce((sum, t) => {
                    if (t.resolvedAt && t.createdAt) {
                        return sum + (t.resolvedAt.getTime() - t.createdAt.getTime()) / (1000 * 60 * 60);
                    }
                    return sum;
                }, 0);
                avgResolutionHours = Math.round((totalHours / agentResolvedTickets.length) * 10) / 10;
            }

            // SLA compliance (excludes Hardware & E-Form tickets)
            const slaTickets = agentResolvedTickets.filter(t => !nonSlaIds.has(t.id) && !isNonSlaTicketType(t) && t.slaTarget);
            const slaBreached = slaTickets.filter(t =>
                t.slaTarget && t.resolvedAt && t.resolvedAt > t.slaTarget
            ).length;
            const slaCompliance = slaTickets.length > 0
                ? Math.round(((slaTickets.length - slaBreached) / slaTickets.length) * 100)
                : 100;

            performances.push({
                agentId: agent.id,
                agentName: agent.fullName,
                siteCode: agent.site?.code || 'N/A',
                totalAssigned,
                resolved,
                avgResolutionHours,
                slaCompliance,
            });
        }

        return performances.sort((a, b) => b.resolved - a.resolved);
    }

    private async getSlaMetrics(siteIds: string[], startDate: Date, endDate: Date, team?: ReportTeam): Promise<SlaMetrics> {
        const resolvedTickets = await this.ticketRepo.find({
            where: {
                id: SUBMITTED_ONLY,
                ...(siteIds.length ? { siteId: In(siteIds) } : {}),
                ...teamWhere(team),
                resolvedAt: Between(startDate, endDate),
            },
        });
        const nonSlaIds = await findNonSlaTicketIds(this.ticketRepo.manager, resolvedTickets);
        const slaEligibleTickets = resolvedTickets.filter(t => !nonSlaIds.has(t.id) && !isNonSlaTicketType(t));

        const totalTickets = slaEligibleTickets.length;
        const breached = slaEligibleTickets.filter(t =>
            t.slaTarget && t.resolvedAt && t.resolvedAt > t.slaTarget
        ).length;
        const onTime = totalTickets - breached;
        const complianceRate = totalTickets > 0 ? Math.round((onTime / totalTickets) * 100) : 100;

        // Avg response time
        let totalResponseMinutes = 0;
        let responseCount = 0;
        resolvedTickets.forEach(t => {
            if (t.firstResponseAt && t.createdAt) {
                totalResponseMinutes += (t.firstResponseAt.getTime() - t.createdAt.getTime()) / (1000 * 60);
                responseCount++;
            }
        });
        const avgResponseTimeMinutes = responseCount > 0
            ? Math.round(totalResponseMinutes / responseCount)
            : 0;

        // Avg resolution time
        let totalResolutionHours = 0;
        resolvedTickets.forEach(t => {
            if (t.resolvedAt && t.createdAt) {
                totalResolutionHours += (t.resolvedAt.getTime() - t.createdAt.getTime()) / (1000 * 60 * 60);
            }
        });
        const avgResolutionTimeHours = resolvedTickets.length > 0
            ? Math.round((totalResolutionHours / resolvedTickets.length) * 10) / 10
            : 0;

        return {
            totalTickets,
            onTime,
            breached,
            complianceRate,
            avgResponseTimeMinutes,
            avgResolutionTimeHours,
        };
    }

    private async getSiteComparison(sites: Site[], startDate: Date, endDate: Date, team?: ReportTeam) {
        // Q15: paralel — versi lama serial per site dan bisa lewat timeout request.
        const results = await Promise.all(
            sites.map(async (site) => ({
                siteCode: site.code,
                siteName: site.name,
                ticketStats: await this.getTicketStats([site.id], startDate, endDate, team),
                slaMetrics: await this.getSlaMetrics([site.id], startDate, endDate, team),
            })),
        );

        return results;
    }

    /**
     * Q7: trend per hari yang MENGHORMATI rentang tanggal permintaan.
     * getTrendData() di manager-dashboard.service hardcode 7 hari terakhir —
     * tidak dipakai ulang di sini supaya periode laporan akurat.
     */
    private async getTrendsForRange(siteIds: string[], startDate: Date, endDate: Date, team?: ReportTeam): Promise<TrendPoint[]> {
        if (siteIds.length === 0) return [];

        const qb = this.ticketRepo.createQueryBuilder('t')
            .select(`to_char(${wibDateSql('t."createdAt"')}, 'YYYY-MM-DD')`, 'day')
            .addSelect('COUNT(*)', 'created')
            .addSelect(`COUNT(*) FILTER (WHERE t.status IN (:...resolvedStatuses) AND t."resolvedAt" IS NOT NULL)`, 'resolved')
            .where('t."siteId" IN (:...ids)', { ids: siteIds })
            .andWhere(SUBMITTED_SQL)
            .andWhere('t."createdAt" BETWEEN :startDate AND :endDate', { startDate, endDate })
            .setParameters({ resolvedStatuses: TICKET_DONE_STATUSES });
        applyTeamFilter(qb, 't', team);

        const rows = await qb
            .groupBy(wibDateSql('t."createdAt"'))
            .orderBy(wibDateSql('t."createdAt"'), 'ASC')
            .getRawMany<{ day: string; created: string; resolved: string }>();

        return rows.map(r => ({
            date: r.day,
            created: parseInt(r.created, 10),
            resolved: parseInt(r.resolved, 10),
        }));
    }

    /** Q7: tiket kritis dalam rentang permintaan (dashboard pakai take-10 tanpa filter tanggal). */
    private async getCriticalTickets(siteIds: string[], startDate: Date, endDate: Date, team?: ReportTeam): Promise<CriticalTicketRow[]> {
        const tickets = await this.ticketRepo.find({
            where: {
                id: SUBMITTED_ONLY,
                ...(siteIds.length ? { siteId: In(siteIds) } : {}),
                ...teamWhere(team),
                priority: TicketPriority.CRITICAL,
                createdAt: Between(startDate, endDate),
            },
            relations: ['assignedTo'],
            order: { createdAt: 'DESC' },
            take: MAX_CRITICAL_ROWS,
        });

        return tickets.map(t => ({
            id: t.id,
            ticketNumber: t.ticketNumber ?? null,
            title: t.title,
            status: t.status,
            createdAt: t.createdAt,
            assignedToName: t.assignedTo?.fullName ?? null,
        }));
    }
}

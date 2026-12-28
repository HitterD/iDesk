import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import type { Ticket } from '../../ticketing/entities/ticket.entity';
import { countsForAgents } from '../overview/report-overview.builder';
import { ReportOverviewService, type ReportData } from '../overview/report-overview.service';
import { createStyledWorkbook } from '../utils/excel-styles.util';
import { summarizePrioritySla } from '../utils/sla-report.util';
import type { ReportScope } from '../utils/report-team-scope.util';
import { buildAgentSheet } from './agent-performance.sheet';
import { buildDetailTicketSheet } from './detail-ticket.sheet';
import { buildMonthlyDashboardSheet } from './monthly-dashboard.sheet';
import { agentsFilename, agentsTitle, summaryFilename, summaryTitle } from './report-naming';

export type ReportWorkbookKind = 'summary' | 'agents';

export interface ReportWorkbook {
    workbook: ExcelJS.Workbook;
    filename: string;
    periodLabel: string;
    scopeLabel: string;
}

const ALL_SITES_LABEL = 'PT Santos Jaya Abadi — All Sites';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The one place report workbooks are made: the downloads of the Reports page (a month, a quarter
 * or any range) and the scheduled mails. Numbers come from the same report as the page and the PDF.
 */
@Injectable()
export class ReportWorkbookService {
    constructor(
        private readonly overviewService: ReportOverviewService,
        private readonly auditService: AuditService,
    ) { }

    /** Excel Ringkasan: `Executive Dashboard` and `Detail Tiket`. */
    async buildSummary(startDate: string, endDate: string, scope: ReportScope = {}): Promise<ReportWorkbook> {
        const data = await this.overviewService.getWorkbookData(startDate, endDate, scope, ALL_SITES_LABEL);
        const workbook = createStyledWorkbook();
        this.addDashboard(workbook, data);
        this.addTicketList(workbook, data, data.tickets);
        return this.result(workbook, summaryFilename(data.period), data);
    }

    /** Excel Kinerja Teknisi: the technician table and only the tickets its team total counts. */
    async buildAgents(startDate: string, endDate: string, scope: ReportScope = {}): Promise<ReportWorkbook> {
        const data = await this.overviewService.getWorkbookData(startDate, endDate, scope, ALL_SITES_LABEL);
        const workbook = createStyledWorkbook();
        buildAgentSheet(workbook, {
            title: agentsTitle(data.period),
            periodLabel: data.period.label,
            scopeLabel: data.overview.scopeLabel,
            agents: data.overview.agents,
            totals: data.overview.agentTotals,
        });
        this.addTicketList(workbook, data, data.tickets.filter((t) => countsForAgents(t, scope)));
        return this.result(workbook, agentsFilename(data.period), data);
    }

    async download(res: Response, kind: ReportWorkbookKind, startDate: string, endDate: string, scope: ReportScope = {}, userId?: string): Promise<void> {
        const report = kind === 'agents'
            ? await this.buildAgents(startDate, endDate, scope)
            : await this.buildSummary(startDate, endDate, scope);

        res.setHeader('Content-Type', XLSX_TYPE);
        res.setHeader('Content-Disposition', `attachment; filename=${report.filename}`);
        if (userId) {
            const name = kind === 'agents' ? 'Kinerja Teknisi' : 'Ringkasan';
            this.auditService.logAsync({
                userId,
                action: AuditAction.REPORT_EXPORT,
                entityType: 'Report',
                entityId: `Excel-${kind}`,
                description: `Unduh Excel ${name} ${report.periodLabel} (${report.scopeLabel})`,
            });
        }
        await report.workbook.xlsx.write(res);
        res.end();
    }

    private result(workbook: ExcelJS.Workbook, filename: string, data: ReportData): ReportWorkbook {
        return { workbook, filename, periodLabel: data.period.label, scopeLabel: data.overview.scopeLabel };
    }

    private addDashboard(workbook: ExcelJS.Workbook, { overview, tickets, sla, period, asOf }: ReportData): void {
        buildMonthlyDashboardSheet(workbook, {
            title: summaryTitle(period),
            periodLabel: period.label,
            startDate: period.start,
            endDate: period.end,
            scopeLabel: overview.scopeLabel,
            kpis: overview.kpis,
            monthly: overview.monthly,
            byPriority: countBy(tickets, (t) => t.priority || 'MEDIUM'),
            byCategory: countBy(tickets, (t) => t.category || 'General'),
            byStatus: countBy(tickets, (t) => t.status || 'OPEN'),
            slaConfigs: sla.slaConfigs,
            slaSummary: summarizePrioritySla(tickets, { asOf, nonSlaIds: sla.nonSlaIds }),
            schedule: sla.schedule,
            workMinutesPerDay: sla.workMinutesPerDay,
        });
    }

    /** Newest first; `listed` keeps the oldest-first order it was read in. */
    private addTicketList(workbook: ExcelJS.Workbook, { sla, asOf }: ReportData, listed: readonly Ticket[]): void {
        buildDetailTicketSheet(workbook, {
            tickets: [...listed].reverse(),
            asOf,
            schedule: sla.schedule,
            nonSlaIds: sla.nonSlaIds,
            cancelActors: sla.cancelActors,
            businessHoursByPriority: sla.businessHoursByPriority,
        });
    }
}

function countBy(tickets: readonly Ticket[], keyOf: (t: Ticket) => string): Record<string, number> {
    return tickets.reduce<Record<string, number>>((acc, t) => {
        const key = keyOf(t);
        acc[key] = (acc[key] || 0) + 1;
        return acc;
    }, {});
}

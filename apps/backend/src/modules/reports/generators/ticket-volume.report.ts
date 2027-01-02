import { unsubmittedDraftSql } from '../../ticketing/utils/draft-visibility.util';
import { Injectable } from '@nestjs/common';
import { wibStartOfToday } from '../../../shared/core/utils/wib-date.util';
import { localDateKey } from '../../sla-config/business-hours.calc';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { metricRate } from '../utils/report-metrics.util';
import { Ticket, TICKET_DONE_STATUSES } from '../../ticketing/entities/ticket.entity';
import { DateRange, ReportResult } from './agent-performance.report';
import { ReportTeam, applyTeamFilter } from '../utils/report-team-scope.util';

export interface VolumeDataPoint {
    date: string;
    created: number;
    resolved: number;
    pending: number;
}

export interface TicketVolumeData {
    daily: VolumeDataPoint[];
    byPriority: Record<string, number>;
    byCategory: Record<string, number>;
    bySource: Record<string, number>;
    byStatus: Record<string, number>;
    summary: {
        totalCreated: number;
        totalResolved: number;
        totalPending: number;
        totalCancelled: number;
        totalEligible: number;
        resolutionRate: number | null;
        avgPerDay: number;
        peakDay: string;
        peakCount: number;
    };
}

/**
 * Ticket Volume Report Generator
 * Generates volume statistics for tickets over a date range
 */
const MS_PER_DAY = 86_400_000;

@Injectable()
export class TicketVolumeReport {
    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
    ) {}

    /**
     * Generate ticket volume data for a date range.
     *
     * @param dateRange - Start and end dates (inclusive on start, exclusive-ish on end depending on caller)
     * @param options - Optional filters
     * @param options.siteId - Filter tickets to a specific site (required for scheduled reports site isolation)
     * @param options.team - Only tickets handled by this team
     */
    async generate(
        dateRange: DateRange,
        options?: { siteId?: string; team?: ReportTeam }
    ): Promise<ReportResult<TicketVolumeData>> {
        const asOf = new Date();
        // Build query with optional site filter
        // Only the columns we aggregate: loading full entities pulled every description
        // (text) of the whole range into memory.
        const qb = this.ticketRepo
            .createQueryBuilder('ticket')
            .select(['ticket.id', 'ticket.createdAt', 'ticket.status', 'ticket.priority', 'ticket.category', 'ticket.source'])
            .where('ticket.createdAt BETWEEN :startDate AND :endDate', {
                startDate: dateRange.startDate,
                endDate: dateRange.endDate,
            })
            .andWhere('ticket.createdAt <= :asOf', { asOf })
            .andWhere(`NOT ${unsubmittedDraftSql('ticket')}`)
            .orderBy('ticket.createdAt', 'ASC');

        if (options?.siteId) {
            qb.andWhere('ticket.siteId = :siteId', { siteId: options.siteId });
        }
        applyTeamFilter(qb, 'ticket', options?.team);

        const tickets = await qb.getMany();

        // Calculate daily volume
        const daily = this.calculateDailyVolume(tickets, dateRange);

        // Group by various fields
        const byPriority = this.groupBy(tickets, 'priority');
        const byCategory = this.groupBy(tickets, 'category');
        const bySource = this.groupBy(tickets, 'source');
        const byStatus = this.groupBy(tickets, 'status');

        // Calculate summary
        const totalCreated = tickets.length;
        const totalResolved = tickets.filter(t => TICKET_DONE_STATUSES.includes(t.status)).length;
        const totalCancelled = tickets.filter(t => String(t.status) === 'CANCELLED').length;
        const totalEligible = totalCreated - totalCancelled;
        const totalPending = tickets.filter(t => ['TODO', 'IN_PROGRESS', 'WAITING_VENDOR'].includes(t.status)).length;
        const avgPerDay = daily.length > 0 ? Math.round((totalCreated / daily.length) * 10) / 10 : 0;

        // Find peak day
        let peakDay = '';
        let peakCount = 0;
        for (const day of daily) {
            if (day.created > peakCount) {
                peakCount = day.created;
                peakDay = day.date;
            }
        }

        return {
            reportType: 'TICKET_VOLUME',
            data: {
                daily,
                byPriority,
                byCategory,
                bySource,
                byStatus,
                summary: {
                    totalCreated,
                    totalResolved,
                    totalPending,
                    totalCancelled,
                    totalEligible,
                    resolutionRate: metricRate(totalResolved, totalEligible),
                    avgPerDay,
                    peakDay,
                    peakCount,
                },
            },
            generatedAt: asOf,
        };
    }

    /**
     * Calculate daily volume for the date range
     */
    private calculateDailyVolume(tickets: Ticket[], dateRange: DateRange): VolumeDataPoint[] {
        const daily: VolumeDataPoint[] = [];
        const dailyMap = new Map<string, { created: number; resolved: number; pending: number }>();

        // Initialize all WIB days in range (UTC keys put 00:00-07:00 WIB on the previous day)
        for (let at = wibStartOfToday(dateRange.startDate).getTime(); at <= dateRange.endDate.getTime(); at += MS_PER_DAY) {
            dailyMap.set(localDateKey(new Date(at)), { created: 0, resolved: 0, pending: 0 });
        }

        // Count tickets per day
        for (const ticket of tickets) {
            const createdDate = localDateKey(new Date(ticket.createdAt));
            const day = dailyMap.get(createdDate);
            if (day) {
                day.created++;
                if (TICKET_DONE_STATUSES.includes(ticket.status)) {
                    day.resolved++;
                } else if (['TODO', 'IN_PROGRESS', 'WAITING_VENDOR'].includes(ticket.status)) {
                    day.pending++;
                }
            }
        }

        // Convert to array
        for (const [date, counts] of dailyMap.entries()) {
            daily.push({
                date,
                created: counts.created,
                resolved: counts.resolved,
                pending: counts.pending,
            });
        }

        return daily.sort((a, b) => a.date.localeCompare(b.date));
    }

    /**
     * Group tickets by a field
     */
    private groupBy(tickets: Ticket[], field: keyof Ticket): Record<string, number> {
        return tickets.reduce((acc, ticket) => {
            const key = String(ticket[field] || 'Unknown');
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
    }
}

import { TICKET_DONE_STATUSES_SQL } from '../../ticketing/utils/ticket-status-sql.util';

export interface MetricCounts {
    agentName: string;
    /** Tickets given to the agent in the period, excluding cancelled ones ("Tugas"). */
    totalAssigned: number;
    totalResolved: number;
    slaEvaluated: number;
    slaCompliant: number;
    slaBreached: number;
    responseSamples: number;
    responseTotalMinutes: number;
    resolutionSamples: number;
    resolutionTotalMinutes: number;
    slaComplianceRate: number | null;
}

export function metricRate(numerator: number, denominator: number): number | null {
    return denominator > 0 ? Math.round(numerator / denominator * 10000) / 100 : null;
}

export function rankAgents<T extends Pick<MetricCounts, 'totalResolved' | 'slaComplianceRate' | 'agentName'>>(rows: readonly T[]): T[] {
    return [...rows].sort((a, b) => b.totalResolved - a.totalResolved
        || (b.slaComplianceRate ?? -1) - (a.slaComplianceRate ?? -1)
        || a.agentName.localeCompare(b.agentName));
}

export function summarizeAgentMetrics<T extends MetricCounts>(rows: readonly T[]) {
    const sum = (key: keyof Omit<MetricCounts, 'agentName' | 'slaComplianceRate'>) => rows.reduce((total, row) => total + row[key], 0);
    const responseSamples = sum('responseSamples');
    const resolutionSamples = sum('resolutionSamples');
    const totalAssigned = sum('totalAssigned');
    const totalResolved = sum('totalResolved');
    const slaEvaluated = sum('slaEvaluated');
    const slaCompliant = sum('slaCompliant');
    return {
        totalAssigned, totalResolved,
        slaEvaluated, slaCompliant, slaBreached: sum('slaBreached'),
        responseSamples, responseTotalMinutes: sum('responseTotalMinutes'),
        resolutionSamples, resolutionTotalMinutes: sum('resolutionTotalMinutes'),
        resolutionRate: metricRate(totalResolved, totalAssigned),
        slaComplianceRate: metricRate(slaCompliant, slaEvaluated),
        avgResponseTimeMinutes: responseSamples ? sum('responseTotalMinutes') / responseSamples : null,
        avgResolutionTimeMinutes: resolutionSamples ? sum('resolutionTotalMinutes') / resolutionSamples : null,
        topAgent: rankAgents(rows).find(row => row.totalResolved > 0) ?? null,
    };
}

/** Tri-state SLA evaluation: 1 = met, 0 = breached, null = excluded or not yet breached. */
export type SlaEvaluationResult = 1 | 0 | null;

export interface SlaEvaluatableTicket {
    status: string;
    createdAt: Date | string;
    resolvedAt?: Date | string | null;
    slaTarget?: Date | string | null;
    firstResponseAt?: Date | string | null;
    firstResponseTarget?: Date | string | null;
    lastPausedAt?: Date | string | null;
    waitingVendorAt?: Date | string | null;
    ticketType?: string | null;
    isNonSla?: boolean;
    requestKind?: unknown;
}

const DONE_SET = new Set(['RESOLVED', 'CLOSED']);
const PENDING_SET = new Set(['TODO', 'IN_PROGRESS', 'WAITING_VENDOR']);

function toValidDate(value: Date | string | null | undefined): Date | null {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Shared TypeScript mirror of `reportMetricSql().slaEvaluation`.
 * Both SQL queries and workbook/PDF aggregators rely on this exact rule:
 * - Cancelled, non-SLA, or targetless tickets -> null (excluded).
 * - Resolved/Closed with valid resolvedAt <= asOf -> 1 if resolvedAt <= slaTarget else 0.
 * - Active tickets (TODO/IN_PROGRESS/WAITING_VENDOR) -> 0 only if active clock already passed slaTarget; else null.
 */
export function evaluateTicketSla(
    ticket: SlaEvaluatableTicket,
    options: { asOf: Date; isNonSla?: boolean },
): SlaEvaluationResult {
    if (options.isNonSla || ticket.isNonSla || ticket.status === 'CANCELLED') return null;
    const createdAt = toValidDate(ticket.createdAt);
    const slaTarget = toValidDate(ticket.slaTarget);
    if (!createdAt || !slaTarget) return null;
    const asOfMs = options.asOf.getTime();

    if (DONE_SET.has(ticket.status)) {
        const resolvedAt = toValidDate(ticket.resolvedAt);
        if (!resolvedAt) return null;
        if (resolvedAt.getTime() < createdAt.getTime() || resolvedAt.getTime() > asOfMs) return null;
        return resolvedAt.getTime() > slaTarget.getTime() ? 0 : 1;
    }

    if (PENDING_SET.has(ticket.status)) {
        const activeClock = ticket.status === 'WAITING_VENDOR'
            ? toValidDate(ticket.lastPausedAt ?? ticket.waitingVendorAt)
            : options.asOf;
        if (!activeClock) return null;
        const clockMs = activeClock.getTime();
        if (clockMs < createdAt.getTime() || clockMs > asOfMs) return null;
        return clockMs > slaTarget.getTime() ? 0 : null;
    }

    return null;
}

/**
 * Shared TypeScript mirror of `reportMetricSql().firstResponseEvaluation`.
 * Returns 1 if firstResponseAt recorded on or before firstResponseTarget, 0 if missed or passed without response, else null.
 */
export function evaluateTicketFirstResponse(
    ticket: SlaEvaluatableTicket,
    options: { asOf: Date; isNonSla?: boolean },
): SlaEvaluationResult {
    if (options.isNonSla || ticket.isNonSla || ticket.status === 'CANCELLED') return null;
    const createdAt = toValidDate(ticket.createdAt);
    const frTarget = toValidDate(ticket.firstResponseTarget);
    if (!createdAt || !frTarget) return null;
    const asOfMs = options.asOf.getTime();

    const firstResponseAt = toValidDate(ticket.firstResponseAt);
    if (firstResponseAt) {
        if (firstResponseAt.getTime() < createdAt.getTime() || firstResponseAt.getTime() > asOfMs) return null;
        return firstResponseAt.getTime() > frTarget.getTime() ? 0 : 1;
    }

    if (DONE_SET.has(ticket.status)) {
        const resolvedAt = toValidDate(ticket.resolvedAt);
        if (!resolvedAt || resolvedAt.getTime() < createdAt.getTime() || resolvedAt.getTime() > asOfMs) return null;
        return resolvedAt.getTime() > frTarget.getTime() ? 0 : null;
    }

    if (PENDING_SET.has(ticket.status)) {
        const activeClock = ticket.status === 'WAITING_VENDOR'
            ? toValidDate(ticket.lastPausedAt ?? ticket.waitingVendorAt)
            : options.asOf;
        if (!activeClock) return null;
        const clockMs = activeClock.getTime();
        if (clockMs < createdAt.getTime() || clockMs > asOfMs) return null;
        return clockMs > frTarget.getTime() ? 0 : null;
    }

    return null;
}

/** Shared SQL expressions. Keep ticket.<property> followed by a space/punctuation, never a newline:
 * TypeORM's property replacer otherwise consumes the newline and misses the column mapping.
 * Completion uses resolvedAt only: closedAt is an administrative event, not a resolution timestamp.
 * SLA is tri-state: 1 compliant, 0 breached, NULL not evaluated/unknown.
 */
export function reportMetricSql(options?: { excludeNonSlaSql?: string }) {
    const done = `ticket.status IN (${TICKET_DONE_STATUSES_SQL})`;
    const pending = `ticket.status IN ('TODO', 'IN_PROGRESS', 'WAITING_VENDOR')`;
    const completion = 'ticket.resolvedAt';
    const validCompletion = `${completion} >= ticket.createdAt AND ${completion} <= :asOf`;
    const responseMinutes = `CASE WHEN ticket.status <> 'CANCELLED' AND ticket.firstResponseAt >= ticket.createdAt AND ticket.firstResponseAt <= :asOf THEN EXTRACT(EPOCH FROM (ticket.firstResponseAt - ticket.createdAt)) / 60 ELSE NULL END`;
    const resolutionMinutes = `CASE WHEN ${done} AND ${validCompletion} THEN EXTRACT(EPOCH FROM (${completion} - ticket.createdAt)) / 60 ELSE NULL END`;
    const pause = 'COALESCE(ticket.lastPausedAt, ticket.waitingVendorAt)';
    const activeClock = `CASE WHEN ticket.status = 'WAITING_VENDOR' THEN ${pause} ELSE :asOf END`;
    const excludeClause = options?.excludeNonSlaSql ? ` OR ${options.excludeNonSlaSql}` : '';
    const slaEvaluation = `CASE WHEN ticket.slaTarget IS NULL OR ticket.status = 'CANCELLED'${excludeClause} THEN NULL WHEN ${done} AND ${validCompletion} THEN CASE WHEN ${completion} > ticket.slaTarget THEN 0 ELSE 1 END WHEN ${pending} AND (${activeClock}) >= ticket.createdAt AND (${activeClock}) <= :asOf AND (${activeClock}) > ticket.slaTarget THEN 0 ELSE NULL END`;
    const validFr = `ticket.firstResponseAt IS NOT NULL AND ticket.firstResponseAt >= ticket.createdAt AND ticket.firstResponseAt <= :asOf`;
    const firstResponseEvaluation = `CASE WHEN ticket.firstResponseTarget IS NULL OR ticket.status = 'CANCELLED'${excludeClause} THEN NULL WHEN ${validFr} THEN CASE WHEN ticket.firstResponseAt > ticket.firstResponseTarget THEN 0 ELSE 1 END WHEN ticket.firstResponseAt IS NULL AND ${done} AND ${validCompletion} AND ${completion} > ticket.firstResponseTarget THEN 0 WHEN ticket.firstResponseAt IS NULL AND ${pending} AND (${activeClock}) >= ticket.createdAt AND (${activeClock}) <= :asOf AND (${activeClock}) > ticket.firstResponseTarget THEN 0 ELSE NULL END`;
    return { done, pending, responseMinutes, resolutionMinutes, slaEvaluation, firstResponseEvaluation };
}

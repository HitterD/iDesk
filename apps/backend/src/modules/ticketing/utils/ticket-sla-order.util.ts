import type { SelectQueryBuilder } from 'typeorm';
import type { Ticket } from '../entities/ticket.entity';
import { addSlaMinutes, isBusinessHoursOnly, type SlaSnapshot } from '../services/sla-clock.service';
import { isSlaTicketSql } from './non-sla-ticket.util';
import { TICKET_INACTIVE_STATUSES_SQL } from './ticket-status-sql.util';

/** Loads the SLA config + business schedule; `undefined` when the clock service is not wired (unit tests). */
export type SlaLoader = () => Promise<SlaSnapshot | undefined>;

/** `sortBy` value of the SLA column: nearest deadline first (ASC) or farthest first (DESC). */
export const SLA_SORT_FIELD = 'sla';

const INACTIVE_SQL = `ticket.status IN (${TICKET_INACTIVE_STATUSES_SQL})`;
const ACTIVE_SQL = `ticket.status NOT IN (${TICKET_INACTIVE_STATUSES_SQL})`;

/**
 * Active SLA tickets whose resolution clock has not started (usually TODO). Their deadline is the one the
 * SLA column shows: projected from `createdAt` with the priority's resolution time and the business hours.
 */
export const UNSTARTED_SLA_SQL = `${ACTIVE_SQL} AND ticket.status <> 'WAITING_VENDOR' AND ticket."slaStartedAt" IS NULL AND ${isSlaTicketSql('ticket')}`;

type SlaRow = { priority?: string | null; createdAt?: Date | string | null; slaTarget?: Date | string | null };

/** Loads the snapshot at most once per request, and only when some row actually needs it. */
export function memoSlaLoader(load?: SlaLoader): SlaLoader | undefined {
    if (!load) return undefined;
    let pending: Promise<SlaSnapshot | undefined> | undefined;
    return () => (pending ??= load());
}

/** Stored target, else the projection the list shows (same rule as `ensureSlaTarget`). */
export function projectedSlaTarget(row: SlaRow, sla?: SlaSnapshot): Date | null {
    if (row.slaTarget) return new Date(row.slaTarget);
    const config = row.priority ? sla?.configs.get(row.priority) : undefined;
    if (!config || !row.createdAt || !sla) return null;
    return addSlaMinutes(new Date(row.createdAt), config.resolutionTimeMinutes, isBusinessHoursOnly(config), sla.schedule);
}

/** An active ticket whose clock has not started but whose projected deadline has passed. */
export function isProjectedOverdue(
    ticket: { status?: string | null; slaStartedAt?: Date | string | null },
    target: Date | null,
    now: Date = new Date(),
): boolean {
    if (!target || ticket.slaStartedAt || !ticket.status) return false;
    if (['WAITING_VENDOR', 'RESOLVED', 'CLOSED', 'CANCELLED'].includes(ticket.status)) return false;
    return target.getTime() < now.getTime();
}

/** Ids, within the builder's filters, of unstarted tickets whose projected deadline has passed. */
export async function findProjectedOverdueIds(qb: SelectQueryBuilder<Ticket>, loadSla: SlaLoader, now = new Date()): Promise<string[]> {
    const rows: Array<SlaRow & { id: string }> = await qb.clone()
        .select('ticket.id', 'id')
        .addSelect('ticket.priority', 'priority')
        .addSelect('ticket.createdAt', 'createdAt')
        .addSelect('ticket.slaTarget', 'slaTarget')
        .andWhere(UNSTARTED_SLA_SQL)
        .getRawMany();
    if (!rows.length) return [];
    const sla = await loadSla();
    if (!sla) return [];
    return rows.filter((row) => (projectedSlaTarget(row, sla)?.getTime() ?? Infinity) < now.getTime()).map((row) => row.id);
}

type RankRow = SlaRow & { id: string; status: string; slaRemainingMinutes?: number | null; isSla?: number | string | boolean };
type Ranked = { id: string; bucket: 0 | 1 | 2; key: number; createdAt: number };

/** 0: running or projected deadline · 1: waiting on a vendor (clock paused) · 2: no SLA. */
export function slaRank(row: RankRow, sla: SlaSnapshot | undefined): Ranked {
    const createdAt = row.createdAt ? new Date(row.createdAt).getTime() : 0;
    if (!Number(row.isSla)) return { id: row.id, bucket: 2, key: 0, createdAt };
    if (row.status === 'WAITING_VENDOR') {
        return { id: row.id, bucket: 1, key: row.slaRemainingMinutes ?? Number.MAX_SAFE_INTEGER, createdAt };
    }
    const target = projectedSlaTarget(row, sla);
    return target ? { id: row.id, bucket: 0, key: target.getTime(), createdAt } : { id: row.id, bucket: 2, key: 0, createdAt };
}

/** Buckets keep their place; only the deadline order flips. Tickets without SLA stay newest first. */
export function compareSlaRank(order: 'ASC' | 'DESC') {
    const dir = order === 'DESC' ? -1 : 1;
    return (a: Ranked, b: Ranked): number => {
        if (a.bucket !== b.bucket) return a.bucket - b.bucket;
        if (a.bucket !== 2 && a.key !== b.key) return (a.key - b.key) * dir;
        if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    };
}

/**
 * One page of ids in SLA order. Active tickets are ranked in memory (their deadline may be a business-hours
 * projection that SQL cannot compute); finished tickets follow, newest first, paged by SQL.
 */
export async function pageIdsBySla(
    qb: SelectQueryBuilder<Ticket>,
    loadSla: SlaLoader | undefined,
    options: { page: number; limit: number; order: 'ASC' | 'DESC'; now?: Date },
): Promise<{ ids: string[]; total: number }> {
    const { page, limit, order } = options;
    const rows: RankRow[] = await qb.clone()
        .select('ticket.id', 'id')
        .addSelect('ticket.status', 'status')
        .addSelect('ticket.priority', 'priority')
        .addSelect('ticket.createdAt', 'createdAt')
        .addSelect('ticket.slaTarget', 'slaTarget')
        .addSelect('ticket.slaRemainingMinutes', 'slaRemainingMinutes')
        .addSelect(`CASE WHEN ${isSlaTicketSql('ticket')} THEN 1 ELSE 0 END`, 'isSla')
        .andWhere(ACTIVE_SQL)
        .getRawMany();
    const needsProjection = rows.some((row) => !row.slaTarget && row.status !== 'WAITING_VENDOR' && Number(row.isSla));
    const sla = needsProjection && loadSla ? await loadSla() : undefined;
    const active = rows.map((row) => slaRank(row, sla)).sort(compareSlaRank(order)).map((row) => row.id);
    const finishedTotal = await qb.clone().andWhere(INACTIVE_SQL).getCount();

    const start = (page - 1) * limit;
    const ids = active.slice(start, start + limit);
    const missing = limit - ids.length;
    if (missing > 0 && finishedTotal > 0) {
        const finished: Array<{ id: string }> = await qb.clone()
            .select('ticket.id', 'id')
            .andWhere(INACTIVE_SQL)
            .orderBy('ticket.createdAt', 'DESC')
            .addOrderBy('ticket.id', 'DESC')
            .offset(Math.max(0, start - active.length))
            .limit(missing)
            .getRawMany();
        ids.push(...finished.map((row) => row.id));
    }
    return { ids, total: active.length + finishedTotal };
}

/** Loads the page's tickets (with the builder's joins) and keeps them in the ranked order. */
export async function loadTicketsInOrder(qb: SelectQueryBuilder<Ticket>, ids: string[]): Promise<Ticket[]> {
    if (!ids.length) return [];
    const tickets = await qb.andWhere('ticket.id IN (:...slaPageIds)', { slaPageIds: ids }).getMany();
    const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
    return ids.map((id) => byId.get(id)).filter((ticket): ticket is Ticket => Boolean(ticket));
}

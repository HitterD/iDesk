import type { SelectQueryBuilder } from 'typeorm';
import type { Ticket } from '../entities/ticket.entity';

/** Nilai khusus filter PIC: tiket yang belum punya PIC. */
export const UNASSIGNED_FILTER = 'unassigned';
const MAX_FILTER_IDS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Query param bisa array, "a,b" atau satu nilai; hasilnya daftar unik, rapi, tanpa nilai kosong. */
export function normalizeIdList(value: unknown, allowed: (v: string) => boolean): string[] | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const raw = Array.isArray(value) ? value : [value];
    const ids = raw
        .flatMap((v) => String(v).split(','))
        .map((v) => v.trim())
        .filter((v) => v.length > 0 && allowed(v));
    const unique = Array.from(new Set(ids)).slice(0, MAX_FILTER_IDS);
    return unique.length > 0 ? unique : undefined;
}

export const toRequesterIds = (value: unknown) => normalizeIdList(value, (v) => UUID_RE.test(v));
export const toAssignedToIds = (value: unknown) =>
    normalizeIdList(value, (v) => v === UNASSIGNED_FILTER || UUID_RE.test(v));

export interface TicketPersonFilter {
    requesterIds?: string[];
    assignedToIds?: string[];
}

/** Filter multi-value Pemohon (ticket.userId) dan PIC (ticket.assignedToId, plus 'unassigned'). */
export function applyPersonFilters(qb: SelectQueryBuilder<Ticket>, filter: TicketPersonFilter): void {
    const { requesterIds, assignedToIds } = filter;
    if (requesterIds?.length) {
        qb.andWhere('ticket.userId IN (:...requesterIds)', { requesterIds });
    }
    if (assignedToIds?.length) {
        const ids = assignedToIds.filter((id) => id !== UNASSIGNED_FILTER);
        const wantsUnassigned = ids.length !== assignedToIds.length;
        if (ids.length && wantsUnassigned) {
            qb.andWhere('(ticket.assignedToId IN (:...assignedToIds) OR ticket.assignedToId IS NULL)', { assignedToIds: ids });
        } else if (ids.length) {
            qb.andWhere('ticket.assignedToId IN (:...assignedToIds)', { assignedToIds: ids });
        } else {
            qb.andWhere('ticket.assignedToId IS NULL');
        }
    }
}

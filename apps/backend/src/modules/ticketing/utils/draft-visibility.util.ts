import { ForbiddenException } from '@nestjs/common';
import type { EntityManager, ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { canAccessDraft, canDelegateEform, isDraftIct, type DraftViewer } from '../../request-flow/domain/eform-delegation';
import { REQUEST_PROCESSOR_ROLES } from '../../request-flow/domain/request-roles';
import { UserRole } from '../../users/enums/user-role.enum';
import type { Ticket } from '../entities/ticket.entity';

/** SQL twin of `isUnsubmittedDraft`, for the ticket under `alias`. */
export const unsubmittedDraftSql = (alias = 'ticket'): string => `EXISTS (
    SELECT 1 FROM request_flows drf JOIN eform_requests de ON de.id = drf."eformRequestId"
     WHERE drf."ticketId" = ${alias}.id
       AND (de.status::text = 'DRAFT' OR (de.status::text = 'CANCELLED' AND de."proposedById" IS NOT NULL AND de."submittedAt" IS NULL)))`;

/** `canAccessDraft` for a ticket list: drafts the viewer may not open are left out. */
export function hideUnsubmittedDrafts<T extends ObjectLiteral>(qb: SelectQueryBuilder<T>, viewer: DraftViewer, alias = 'ticket'): void {
    if (viewer.role === UserRole.ADMIN) return;
    const role = viewer.role as UserRole;
    const allowed = [`NOT ${unsubmittedDraftSql(alias)}`];
    if (viewer.userId) allowed.push(`${alias}."userId" = :draftViewerId`);
    if (viewer.userId && canDelegateEform(role)) allowed.push(`${alias}."createdById" = :draftViewerId`);
    if (viewer.siteId && REQUEST_PROCESSOR_ROLES.includes(role)) allowed.push(`${alias}."siteId" = :draftSiteId`);
    qb.andWhere(`(${allowed.join(' OR ')})`, { draftViewerId: viewer.userId ?? null, draftSiteId: viewer.siteId ?? null });
}

type DraftTicket = Pick<Partial<Ticket>, 'id' | 'userId' | 'createdById' | 'siteId'>;
type TicketViewer = { id?: string | null; role: UserRole | string; siteId?: string | null };

/** True when the ticket carries a draft its requester has not submitted (or that was withdrawn before that). */
export async function hasUnsubmittedDraft(manager: Pick<EntityManager, 'query'> | null | undefined, ticketId: string | undefined): Promise<boolean> {
    // Same tolerance as `requestFlowSummary`: a manager without raw queries (unit doubles) means no flow.
    if (!ticketId || !manager || typeof manager.query !== 'function') return false;
    const rows: { draft?: boolean }[] | undefined = await manager.query(`SELECT ${unsubmittedDraftSql('t')} AS draft FROM tickets t WHERE t.id = $1`, [ticketId]);
    return rows?.[0]?.draft === true;
}

/** True when the ticket is a draft this person may not see; the database is only asked when the answer depends on it. */
export async function isDraftHiddenFrom(manager: Pick<EntityManager, 'query'> | null | undefined, ticket: DraftTicket, viewer: TicketViewer): Promise<boolean> {
    const who: DraftViewer = { userId: viewer.id, role: viewer.role, siteId: viewer.siteId ?? null };
    if (isDraftIct(who, ticket.siteId)) return false;
    if (canAccessDraft(who, { requesterId: ticket.userId ?? null, createdById: ticket.createdById, siteId: ticket.siteId })) return false;
    return hasUnsubmittedDraft(manager, ticket.id);
}

export async function assertDraftVisible(manager: Pick<EntityManager, 'query'> | null | undefined, ticket: DraftTicket, viewer: TicketViewer): Promise<void> {
    if (await isDraftHiddenFrom(manager, ticket, viewer)) throw new ForbiddenException('Access to this ticket is forbidden');
}

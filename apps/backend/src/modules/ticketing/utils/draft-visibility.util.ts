import { ForbiddenException } from '@nestjs/common';
import { Raw, type EntityManager, type FindOperator, type ObjectLiteral, type SelectQueryBuilder } from 'typeorm';
import { canAccessDraft, canDelegateEform, isDraftIct, type DraftViewer } from '../../request-flow/domain/eform-delegation';
import { REQUEST_PROCESSOR_ROLES } from '../../request-flow/domain/request-roles';
import { UserRole } from '../../users/enums/user-role.enum';
import type { Ticket } from '../entities/ticket.entity';

/** SQL twin of `isUnsubmittedDraft`, for the ticket whose id is `id` (TypeORM only quotes it when a space follows). */
const unsubmittedDraftSqlOf = (id: string): string => `EXISTS (
    SELECT 1 FROM request_flows drf JOIN eform_requests de ON de.id = drf."eformRequestId"
     WHERE drf."ticketId" = ${id} AND (de.status::text = 'DRAFT' OR (de.status::text = 'CANCELLED' AND de."proposedById" IS NOT NULL AND de."submittedAt" IS NULL)))`;

export const unsubmittedDraftSql = (alias = 'ticket'): string => unsubmittedDraftSqlOf(`${alias}.id`);

/** `id` condition for `find`/`count`: for boards and figures no draft belongs on, whoever looks. */
export const SUBMITTED_ONLY: FindOperator<any> = Raw((id) => `NOT ${unsubmittedDraftSqlOf(id)}`);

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

/** Of `userIds`, those who may read the ticket's chat now: everyone, unless it is a draft. Keeps their order. */
export async function readersOf(manager: Pick<EntityManager, 'query'> | null | undefined, ticketId: string, userIds: readonly string[]): Promise<string[]> {
    if (userIds.length === 0 || !(await hasUnsubmittedDraft(manager, ticketId))) return [...userIds];
    const rows: { id: string; role: string; siteId: string | null; requesterId: string; createdById: string | null; ticketSiteId: string | null }[] = await manager!.query(
        `SELECT u.id, u.role::text AS role, u."siteId", t."userId" AS "requesterId", t."createdById", t."siteId" AS "ticketSiteId"
           FROM tickets t JOIN users u ON u.id = ANY($2::uuid[]) WHERE t.id = $1`,
        [ticketId, userIds],
    );
    const allowed = new Set(rows.filter((u) => canAccessDraft(
        { userId: u.id, role: u.role, siteId: u.siteId }, { requesterId: u.requesterId, createdById: u.createdById, siteId: u.ticketSiteId },
    )).map((u) => u.id));
    return userIds.filter((id) => allowed.has(id));
}

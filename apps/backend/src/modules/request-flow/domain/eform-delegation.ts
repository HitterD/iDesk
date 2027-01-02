import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Repository } from 'typeorm';
import { EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { REQUEST_PROCESSOR_ROLES } from './request-roles';

/** Roles allowed to file an E-Form (PAPER_UPLOAD) on behalf of another active employee. */
export const EFORM_DELEGATION_ROLES: readonly UserRole[] = [
    UserRole.ADMIN,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
];

export const DELEGATION_MESSAGES = {
    forbidden: 'Hanya Admin dan Agent Operational Support yang dapat membuat E-Form untuk user lain',
    invalidRequester: 'Pemohon yang dipilih tidak valid',
    inactiveRequester: 'Pemohon yang dipilih tidak ditemukan atau tidak aktif',
    inAppDeferred: 'Pengajuan dengan alur persetujuan aplikasi tidak dapat dibuatkan atas nama user lain',
} as const;

export const canDelegateEform = (role: UserRole): boolean => EFORM_DELEGATION_ROLES.includes(role);

/** Creator who filed a delegated E-Form and STILL holds a delegation role (ADMIN / AGENT_OPERATIONAL_SUPPORT). */
export const isDelegatedCreator = (
    actor: { userId: string; role: UserRole },
    ticketCreatedById: string | null | undefined,
): boolean => Boolean(ticketCreatedById) && ticketCreatedById === actor.userId && canDelegateEform(actor.role);

export interface DraftViewer { userId?: string | null; role: UserRole | string; siteId?: string | null }
/** Who an unsubmitted draft belongs to: its requester, whoever prepared it, and the site of its ticket. */
export interface DraftOwnership { requesterId: string | null; createdById: string | null | undefined; siteId: string | null | undefined }

/** Not submitted by its requester yet, or withdrawn before it ever was: its content is not public. */
export const isUnsubmittedDraft = (eform: { status: string; proposedById?: string | null; submittedAt?: Date | string | null }): boolean =>
    eform.status === EFormStatus.DRAFT
    || (eform.status === EFormStatus.CANCELLED && Boolean(eform.proposedById) && !eform.submittedAt);

/** ICT allowed on a draft: an admin, or a request processor of the ticket's site. Never MANAGER. */
export const isDraftIct = (viewer: DraftViewer, ticketSiteId: string | null | undefined): boolean =>
    viewer.role === UserRole.ADMIN
    || (REQUEST_PROCESSOR_ROLES.includes(viewer.role as UserRole) && Boolean(viewer.siteId) && viewer.siteId === ticketSiteId);

/**
 * The one rule for an unsubmitted draft, for reading as well as cancelling it: its requester, its creator while they
 * hold a delegation role, and the authorised ICT. Nobody else, whatever they may see of submitted requests (MANAGER,
 * approvers, participants). `hideUnsubmittedDrafts` is the same rule in SQL for the ticket lists.
 */
export const canAccessDraft = (viewer: DraftViewer, draft: DraftOwnership): boolean =>
    Boolean(viewer.userId) && (
        viewer.userId === draft.requesterId
        || isDelegatedCreator({ userId: viewer.userId!, role: viewer.role as UserRole }, draft.createdById)
        || isDraftIct(viewer, draft.siteId)
    );

export interface TargetRequesterSummary {
    id: string;
    fullName: string;
    jobTitle: string;
    department: string;
    site: string;
}

export type ResolvedTargetRequester =
    | { isDelegated: false; requesterId: string }
    | { isDelegated: true; requesterId: string; requester: User };

/** Formats a safe requester summary without NIK (`employeeId`), email, or credentials. */
export function toRequesterSummary(user: User): TargetRequesterSummary {
    return {
        id: user.id,
        fullName: user.fullName,
        jobTitle: (user.jobTitle ?? '').trim(),
        department: user.department?.name ?? '',
        site: (user.site?.code ?? user.site?.name ?? '').trim(),
    };
}

/**
 * Resolves the target requester for delegated E-Form endpoints.
 * Role check runs BEFORE UUID validation or DB lookups so unauthorized roles always receive 403
 * and cannot probe whether a given ID exists.
 */
export async function resolveTargetRequester(
    actor: { userId: string; role: UserRole },
    requestedId: string | null | undefined,
    userRepo: Pick<Repository<User>, 'findOne'>,
): Promise<ResolvedTargetRequester> {
    const trimmed = typeof requestedId === 'string' ? requestedId.trim() : '';
    if (!trimmed || trimmed === actor.userId) {
        return { isDelegated: false, requesterId: actor.userId };
    }
    if (!canDelegateEform(actor.role)) {
        throw new ForbiddenException(DELEGATION_MESSAGES.forbidden);
    }
    if (!isUUID(trimmed)) {
        throw new BadRequestException(DELEGATION_MESSAGES.invalidRequester);
    }
    const requester = await userRepo.findOne({
        where: { id: trimmed, isActive: true },
        relations: ['department', 'site'],
    });
    if (!requester || requester.isActive === false) {
        throw new BadRequestException(DELEGATION_MESSAGES.inactiveRequester);
    }
    return { isDelegated: true, requesterId: requester.id, requester };
}

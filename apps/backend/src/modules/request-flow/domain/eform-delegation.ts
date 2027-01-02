import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';

/** Roles allowed to file an E-Form (PAPER_UPLOAD) on behalf of another active employee. */
export const EFORM_DELEGATION_ROLES: readonly UserRole[] = [
    UserRole.ADMIN,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
];

export const DELEGATION_MESSAGES = {
    forbidden: 'Hanya Admin dan Agent Operational Support yang dapat membuat E-Form untuk user lain',
    invalidRequester: 'Pemohon yang dipilih tidak valid',
    inactiveRequester: 'Pemohon yang dipilih tidak ditemukan atau tidak aktif',
    nasDeferred: 'Pengajuan Synology NAS atas nama user lain memerlukan pemeriksaan dan tanda tangan pemohon (fitur serah-terima menyusul). Pilih jenis E-Form lain atau minta pemohon mengajukan langsung.',
    inAppDeferred: 'Pengajuan dengan alur persetujuan aplikasi tidak dapat dibuatkan atas nama user lain',
} as const;

export const canDelegateEform = (role: UserRole): boolean => EFORM_DELEGATION_ROLES.includes(role);

/** Creator who filed a delegated E-Form and STILL holds a delegation role (ADMIN / AGENT_OPERATIONAL_SUPPORT). */
export const isDelegatedCreator = (
    actor: { userId: string; role: UserRole },
    ticketCreatedById: string | null | undefined,
): boolean => Boolean(ticketCreatedById) && ticketCreatedById === actor.userId && canDelegateEform(actor.role);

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

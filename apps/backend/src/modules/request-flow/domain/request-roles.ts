import { ForbiddenException } from '@nestjs/common';
import { ICT_ROLES } from '../../eform-request/eform-roles.constants';
import { UserRole } from '../../users/enums/user-role.enum';

/** The exception is site-local even for roles that normally have cross-site access. */
export function assertLocalIct(
    actor: { role: UserRole; siteId?: string | null }, ticketSiteId: string | null, requestSiteId: string | null,
): void {
    if (!ICT_ROLES.includes(actor.role) || !actor.siteId || actor.siteId !== ticketSiteId || actor.siteId !== requestSiteId) {
        throw new ForbiddenException('Pengecualian ini hanya untuk tim ICT di lokasi permintaan');
    }
}

/** IT staff who process requests (review, remind, import paper signatures, later steps). Credential readers stay ICT_ROLES. */
export const REQUEST_PROCESSOR_ROLES: readonly UserRole[] = [
    UserRole.ADMIN,
    UserRole.AGENT_ADMIN,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
    UserRole.AGENT,
];

/** Who besides the requester and the flow's approvers may open a request's document (site isolation applies on top). */
export const REQUEST_DOCUMENT_VIEWER_ROLES: readonly UserRole[] = [...REQUEST_PROCESSOR_ROLES, UserRole.MANAGER];

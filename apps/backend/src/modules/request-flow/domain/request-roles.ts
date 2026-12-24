import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';

/** IT staff who process requests (review, remind, import paper signatures, later steps). Credential readers (CREDENTIAL_READER_ROLES) are the same roles. */
export const REQUEST_PROCESSOR_ROLES: readonly UserRole[] = [
    UserRole.ADMIN,
    UserRole.AGENT_ADMIN,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
    UserRole.AGENT,
];

/** Same ICT set as the install/fulfill stages (REQUEST_PROCESSOR_ROLES); site-local even for roles with cross-site access. */
export function assertLocalIct(
    actor: { role: UserRole; siteId?: string | null }, ticketSiteId: string | null, requestSiteId: string | null,
): void {
    if (!REQUEST_PROCESSOR_ROLES.includes(actor.role) || !actor.siteId || actor.siteId !== ticketSiteId || actor.siteId !== requestSiteId) {
        throw new ForbiddenException('Pengecualian ini hanya untuk tim ICT di lokasi permintaan');
    }
}

/** Who besides the requester and the flow's approvers may open a request's document (site isolation applies on top). */
export const REQUEST_DOCUMENT_VIEWER_ROLES: readonly UserRole[] = [...REQUEST_PROCESSOR_ROLES, UserRole.MANAGER];

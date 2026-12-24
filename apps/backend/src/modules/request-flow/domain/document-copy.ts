import { CREDENTIAL_READER_ROLES } from '../../eform-request/eform-roles.constants';
import { resolveSiteScope, type SiteActor } from '../../../shared/core/utils/site-scope.util';

/** FULL carries the password; MASKED is the same document with the password never written into it. */
export type DocumentCopy = 'FULL' | 'MASKED';

/**
 * The one rule for who gets the copy with the password: the requester, and ICT of the request's site (ADMIN: every
 * site) — the same people who may read the credentials. An approver, GM or MANAGER gets the masked copy; an approver
 * who is ICT of another site does too.
 */
export function copyForViewer(viewer: SiteActor & { userId: string }, requesterId: string, siteId: string | null | undefined): DocumentCopy {
    if (viewer.userId === requesterId) return 'FULL';
    if (!CREDENTIAL_READER_ROLES.includes(viewer.role)) return 'MASKED';
    const scope = resolveSiteScope(viewer);
    return scope.mode === 'all' || (scope.mode === 'site' && Boolean(siteId) && scope.siteId === siteId) ? 'FULL' : 'MASKED';
}

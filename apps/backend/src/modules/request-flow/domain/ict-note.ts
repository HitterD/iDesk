import type { EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { CREDENTIAL_READER_ROLES } from '../../eform-request/eform-roles.constants';
import type { UserRole } from '../../users/enums/user-role.enum';
import { resolveSiteScope } from '../../../shared/core/utils/site-scope.util';

/** "Catatan untuk pemohon": what IT wrote when it gave the access. Kept in the e-form's `formData` (jsonb, so no migration). */
export const ICT_NOTE_KEY = 'fulfillmentNotes';

type WithFormData = Pick<EFormRequest, 'formData'>;

/** The note as stored ('' = none). Only for readers `mayReadIctNote` lets through. */
export const ictNoteOf = (eform: WithFormData): string => {
    const note = eform.formData?.[ICT_NOTE_KEY];
    return typeof note === 'string' ? note.trim() : '';
};

/** The part of `formData` that keeps the note when the rest is written again. */
export const ictNoteMark = (note: string): Record<string, string> => (note ? { [ICT_NOTE_KEY]: note } : {});

/** The note is for the requester and ICT of the request's site; the approvers, the GM and MANAGER never get it. */
export function mayReadIctNote(
    viewer: { userId?: string; role: UserRole; siteId?: string | null },
    request: { requesterId: string; siteId?: string | null },
): boolean {
    if (viewer.userId && viewer.userId === request.requesterId) return true;
    if (!CREDENTIAL_READER_ROLES.includes(viewer.role)) return false;
    const scope = resolveSiteScope({ role: viewer.role, siteId: viewer.siteId ?? null });
    return scope.mode === 'all' || (scope.mode === 'site' && scope.siteId === request.siteId);
}

/** A copy of the request without the note, for everyone else. */
export function withoutIctNote<T extends object>(request: T): T {
    const { [ICT_NOTE_KEY]: _note, ...formData } = (request as unknown as WithFormData).formData ?? {};
    // Same prototype: the entity's serialization rules stay in force.
    return Object.assign(Object.create(Object.getPrototypeOf(request)), request, { formData });
}

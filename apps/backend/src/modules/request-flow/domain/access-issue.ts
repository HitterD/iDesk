import { EFormStatus, type EFormRequest } from '../../eform-request/entities/eform-request.entity';

/** Kept in the e-form's `formData` (jsonb, so no migration) until IT gives the access again. */
export const ACCESS_ISSUE_KEY = 'accessIssue';

/** "Akses belum berfungsi": what the requester reported about an access IT had already given. */
export interface AccessIssue { note: string; byName: string; at: string }

/** The issue IT still has to fix; null once the access was given again or the request moved elsewhere. */
export function openAccessIssue(eform: Pick<EFormRequest, 'status' | 'formData'> | null | undefined): AccessIssue | null {
    if (eform?.status !== EFormStatus.PENDING_ICT) return null;
    const raw = eform.formData?.[ACCESS_ISSUE_KEY] as Partial<AccessIssue> | undefined;
    return raw && typeof raw.note === 'string' && typeof raw.at === 'string'
        ? { note: raw.note, byName: typeof raw.byName === 'string' ? raw.byName : '', at: raw.at }
        : null;
}

/** Column values that take a given access back to IT's step. The final document stays; the next one is a new version. */
export function backToIct(eform: Pick<EFormRequest, 'formData'>, issue: { note: string; byName: string }, now: Date = new Date()): Partial<EFormRequest> {
    const accessIssue: AccessIssue = { note: issue.note.trim(), byName: issue.byName, at: now.toISOString() };
    return { status: EFormStatus.PENDING_ICT, resolvedAt: null as never, formData: { ...(eform.formData ?? {}), [ACCESS_ISSUE_KEY]: accessIssue } };
}

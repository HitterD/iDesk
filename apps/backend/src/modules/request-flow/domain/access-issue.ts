import { EFormStatus, type EFormRequest } from '../../eform-request/entities/eform-request.entity';

/** Kept in the e-form's `formData` (jsonb, so no migration) until IT gives the access again. */
export const ACCESS_ISSUE_KEY = 'accessIssue';

/** Set when a request is closed without a new signed form although an access was given earlier: that access stays. */
export const ACCESS_KEPT_KEY = 'accessKeptOnClosure';

/** Statuses an open report survives: with IT, or waiting for a form that has to be signed again after an edit. */
const STILL_OPEN: readonly EFormStatus[] = [
    EFormStatus.PENDING_ICT, EFormStatus.AWAITING_SIGNED_UPLOAD, EFormStatus.PENDING_REVIEW, EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM,
];

/** "Akses belum berfungsi": what the requester reported about an access IT had already given. */
export interface AccessIssue { note: string; byName: string; at: string }

/** The issue IT still has to fix; null once the access was given again or the request ended. */
export function openAccessIssue(eform: Pick<EFormRequest, 'status' | 'formData'> | null | undefined): AccessIssue | null {
    if (!eform || !STILL_OPEN.includes(eform.status)) return null;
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

import { EFormStatus, EFormType, type EFormRequest } from '../../eform-request/entities/eform-request.entity';

const PAPER_STATUSES: readonly EFormStatus[] = [EFormStatus.AWAITING_SIGNED_UPLOAD, EFormStatus.PENDING_ICT];
const IN_APP_STATUSES: readonly EFormStatus[] = [EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM, EFormStatus.PENDING_ICT];

export type SignedFormRefusal = 'NOT_SIGNED_FLOW' | 'DENIED' | 'WRONG_STATE';

/** An older request that is signed in the app; a new one is always printed, signed and uploaded. */
export const isSignedInApp = (eform: Pick<EFormRequest, 'approvalMode'>): boolean => eform.approvalMode !== 'PAPER_UPLOAD';

/**
 * Whether this person may bring in (or replace) the signed form now, wherever the file comes from: the computer or the
 * chat. The server's check and the button on the ticket page both come from here. Null = allowed.
 */
export function signedFormRefusal(
    eform: Pick<EFormRequest, 'approvalMode' | 'formType' | 'status'>,
    who: { isRequester: boolean; isIct: boolean; isDelegatedCreator?: boolean },
): SignedFormRefusal | null {
    const inApp = isSignedInApp(eform);
    if (inApp && eform.formType === EFormType.SYNOLOGY_NAS) return 'NOT_SIGNED_FLOW';
    if (!who.isRequester && !who.isIct && !who.isDelegatedCreator) return 'DENIED';
    // Signed in the app: only IT brings in a paper form, to finish with it. The approval goes on untouched until then.
    if (inApp && !who.isIct) return 'NOT_SIGNED_FLOW';
    return (inApp ? IN_APP_STATUSES : PAPER_STATUSES).includes(eform.status) ? null : 'WRONG_STATE';
}

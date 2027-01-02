/** A draft was cancelled from its ticket: `{ requesterId, eformRequestId }`; the notification centre drops its to-do. */
export const EFORM_DRAFT_CANCELLED_EVENT = 'eform.draft-cancelled';
export interface EformDraftCancelledPayload { requesterId: string; eformRequestId: string }

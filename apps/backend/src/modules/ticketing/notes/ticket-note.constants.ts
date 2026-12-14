import { SHEET_MESSAGE_MAX_LENGTH } from '../../../shared/core/validators/sheet-format.validator';

export const NOTE_TITLE_MAX_LENGTH = 200;
/**
 * Matches the public reply limit (POST /tickets/:id/reply) so a discussion message —
 * including a pasted GFM table — can always be shared to the requester unchanged.
 */
export const NOTE_MESSAGE_MAX_LENGTH = SHEET_MESSAGE_MAX_LENGTH;
export const NOTE_PREVIEW_MAX_LENGTH = 200;

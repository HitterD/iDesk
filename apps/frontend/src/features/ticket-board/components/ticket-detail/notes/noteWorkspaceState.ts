import type { SheetTable } from '../sheet/sheetTable';
import type { NoteTab, TicketNote } from './types';

export const NOTE_TITLE_MAX_LENGTH = 200;

/** Where the user goes after leaving the workspace: the notes list, or out of the overlay. */
export type NoteExitTarget = 'list' | 'close';

export interface DiscussionDraft {
    content: string;
    files: File[];
    mentions: string[];
    table: SheetTable | null;
}

export const EMPTY_DISCUSSION_DRAFT: DiscussionDraft = { content: '', files: [], mentions: [], table: null };

export function isDiscussionDraftDirty(draft: DiscussionDraft): boolean {
    return draft.content.trim().length > 0 || draft.files.length > 0 || Boolean(draft.table);
}

/**
 * Document first so wide tables get the full width; a note with unread discussion
 * (typically opened from a notification) opens on Diskusi instead.
 */
export function resolveInitialTab(note: Pick<TicketNote, 'hasUnread' | 'hasMention'> | undefined): NoteTab {
    return note?.hasUnread || note?.hasMention ? 'chat' : 'doc';
}

/** A draft has changes worth keeping only when it has a title or document content. */
export function isDraftDirty(title: string, documentEmpty: boolean): boolean {
    return title.trim().length > 0 || !documentEmpty;
}

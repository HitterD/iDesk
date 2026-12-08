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
    sending?: boolean;
    requestId?: string;
    requestPayloadKey?: string;
}

export const EMPTY_DISCUSSION_DRAFT: DiscussionDraft = { content: '', files: [], mentions: [], table: null };

export function createEmptyDiscussionDraft(): DiscussionDraft {
    return { ...EMPTY_DISCUSSION_DRAFT, requestId: crypto.randomUUID() };
}

export function discussionPayloadKey(draft: Pick<DiscussionDraft, 'content' | 'files' | 'mentions' | 'table'>): string {
    return JSON.stringify({
        content: draft.content,
        mentions: draft.mentions,
        table: draft.table,
        files: draft.files.map(file => [file.name, file.size, file.lastModified]),
    });
}

export function clearSentDiscussionDraft(
    current: DiscussionDraft,
    sent: { content: string; files: File[]; table: SheetTable | null },
): DiscussionDraft {
    const sameContent = current.content === sent.content;
    return {
        content: sameContent ? '' : current.content,
        files: current.files.filter(file => !sent.files.includes(file)),
        mentions: sameContent ? [] : current.mentions,
        table: current.table === sent.table ? null : current.table,
        sending: false,
        requestId: crypto.randomUUID(),
        requestPayloadKey: undefined,
    };
}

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

import type { SheetTable } from '../sheet/sheetTable';
import type { NoteMessage, NoteTab, TicketNote } from './types';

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
    uploadedIds?: Record<string, string>;
}

export const EMPTY_DISCUSSION_DRAFT: DiscussionDraft = { content: '', files: [], mentions: [], table: null };

const FILE_TOKENS = new WeakMap<File, string>();

/** Stable unique token per `File` instance (distinguishes distinct File objects with identical metadata). */
export function getFileToken(file: File): string {
    let token = FILE_TOKENS.get(file);
    if (!token) {
        token = crypto.randomUUID();
        FILE_TOKENS.set(file, token);
    }
    return token;
}

export function createEmptyDiscussionDraft(): DiscussionDraft {
    return { ...EMPTY_DISCUSSION_DRAFT, requestId: crypto.randomUUID() };
}

export function discussionPayloadKey(draft: Pick<DiscussionDraft, 'content' | 'files' | 'mentions' | 'table'>): string {
    return JSON.stringify({
        content: draft.content,
        mentions: draft.mentions,
        table: draft.table,
        files: draft.files.map(getFileToken),
    });
}

export function isConfirmedNoteMessage(
    saved: Partial<NoteMessage> | undefined,
    expected: { content: string; mentionedUserIds: string[]; attachmentIds: string[] },
): boolean {
    if (!saved) return true;
    if (saved.content !== undefined && saved.content !== expected.content) return false;
    if (saved.mentionedUserIds !== undefined) {
        const expectedMentions = [...new Set(expected.mentionedUserIds)].sort();
        const actualMentions = [...new Set(saved.mentionedUserIds)].sort();
        if (actualMentions.length !== expectedMentions.length || actualMentions.some((id, i) => id !== expectedMentions[i])) return false;
    }
    if (saved.attachmentIds !== undefined) {
        if (saved.attachmentIds.length !== expected.attachmentIds.length
            || saved.attachmentIds.some((id, i) => id !== expected.attachmentIds[i])) return false;
    }
    return true;
}

export function clearSentDiscussionDraft(
    current: DiscussionDraft,
    sent: { content: string; files: File[]; table: SheetTable | null },
): DiscussionDraft {
    const sameContent = current.content === sent.content;
    const remainingFiles = current.files.filter(file => !sent.files.includes(file));
    const remainingTokens = new Set(remainingFiles.map(getFileToken));
    const uploadedIds = current.uploadedIds
        ? Object.fromEntries(Object.entries(current.uploadedIds).filter(([key]) => remainingTokens.has(key.split('::')[1] ?? '')))
        : undefined;
    return {
        content: sameContent ? '' : current.content,
        files: remainingFiles,
        mentions: sameContent ? [] : current.mentions,
        table: current.table === sent.table ? null : current.table,
        sending: false,
        requestId: crypto.randomUUID(),
        requestPayloadKey: undefined,
        uploadedIds,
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

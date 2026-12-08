import type { JSONContent } from '@tiptap/react';

export interface NoteUser { id: string; fullName: string; avatarUrl?: string }
export interface TicketNote {
    id: string; ticketId: string; title: string; createdById: string;
    document: JSONContent; contentVersion: number; eventSequence: number;
    hasUnread: boolean; hasMention: boolean; ticketStatus?: string; lastReadSequence?: number;
    members?: NoteUser[]; selectedSolutionMessageId?: string | null; selectedById?: string | null; selectedAt?: string;
    createdAt?: string; updatedAt?: string;
}
/** Card metadata from `GET /tickets/:id/notes` (the list never carries the full document). */
export interface TicketNoteSummary extends Omit<TicketNote, 'document'> {
    createdBy?: NoteUser | null; memberCount?: number; previewText?: string; hasTable?: boolean;
    matchedSearch?: boolean;
}
export interface NoteMessage {
    id: string; authorId: string; content: string; sequence: number; createdAt: string;
    mentionedUserIds: string[]; attachmentIds: string[];
}
export interface NoteSession { sessionId: string; leaseUntil: string; contentVersion: number; document: JSONContent }
export type NoteTab = 'doc' | 'chat';
export const notePath = (ticketId: string, noteId?: string) => `/tickets/${ticketId}/notes${noteId ? `/${noteId}` : ''}`;
export const EMPTY_NOTE_DOCUMENT: JSONContent = { type: 'doc', content: [] };

import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { DataSource, In, IsNull, MoreThan } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { TicketNote } from './entities/ticket-note.entity';
import { TicketNoteMember } from './entities/ticket-note-member.entity';
import { TicketNoteMessage } from './entities/ticket-note-message.entity';
import { TicketNoteAccessService } from './ticket-note-access.service';
import { resolveTicketViewerAccess } from '../services/ticket-oracle-access';
import { isDraftHiddenFrom } from '../utils/draft-visibility.util';
import { extractNoteDocumentText, summarizeNoteDocument, summarizeNoteMessage } from './ticket-note-summary';

export interface NoteMemberView { id: string; fullName: string; avatarUrl: string }
export type NoteListItem = Omit<TicketNote, 'document'> & {
    hasUnread: boolean; hasMention: boolean; members: NoteMemberView[];
    createdBy: NoteMemberView | null; memberCount: number; previewText: string; hasTable: boolean;
    matchedSearch?: boolean;
};

@Injectable()
export class TicketNoteQueryService {
    constructor(private readonly source: DataSource, private readonly access: TicketNoteAccessService) {}

    async list(ticketId: string, actorId: string, search = '') {
        await this.access.assertHandler(ticketId, actorId);
        const members = await this.source.manager.find(TicketNoteMember, { where: { userId: actorId } });
        if (!members.length) return [];
        const term = search.trim().toLowerCase();
        const notes = await this.source.manager.find(TicketNote, {
            where: { id: In(members.map(member => member.noteId)), ticketId, deletedAt: IsNull() },
            order: { updatedAt: 'DESC' },
            ...(term ? {} : { take: 100 }),
        });
        const result: NoteListItem[] = [];
        for (const note of notes) {
            const membership = members.find(member => member.noteId === note.id);
            if (!membership || note.ticketId !== ticketId || note.deletedAt) continue;
            try {
                await this.access.assertMember(note.id, actorId, undefined, false, ticketId);
                if (term && !await this.matchesSearch(note, term)) continue;
                const flags = await this.unread(note.id, actorId, membership.lastReadSequence);
                result.push({ ...await this.card(note), ...flags, ...(term ? { matchedSearch: true } : {}) });
                if (result.length >= 100) break;
            } catch (error) {
                if (!(error instanceof NotFoundException)) throw error;
            }
        }
        return result;
    }

    private async matchesSearch(note: TicketNote, term: string): Promise<boolean> {
        if ((note.title ?? '').toLowerCase().includes(term)) return true;
        if (extractNoteDocumentText(note.document).toLowerCase().includes(term)) return true;
        const messages = await this.source.manager.find(TicketNoteMessage, { where: { noteId: note.id }, select: ['content'] });
        return messages.some(message => (message.content ?? '').toLowerCase().includes(term)
            || summarizeNoteMessage(message.content).toLowerCase().includes(term));
    }

    /** Card metadata for the Grid/List view; the full document never leaves this method. */
    private async card(note: TicketNote): Promise<Omit<NoteListItem, 'hasUnread' | 'hasMention'>> {
        const { document, ...summary } = note;
        const members = await this.members(note.id);
        const { previewText, hasTable } = summarizeNoteDocument(document);
        const preview = previewText || summarizeNoteMessage((await this.source.manager.findOne(TicketNoteMessage, {
            where: { noteId: note.id }, order: { sequence: 'DESC' }, select: ['content'] }))?.content);
        return { ...summary, members, memberCount: members.length, previewText: preview, hasTable,
            createdBy: members.find(member => member.id === note.createdById) ?? null };
    }

    async detail(noteId: string, actorId: string, ticketId?: string) {
        const { note, ticket, member } = await this.access.assertMember(noteId, actorId, undefined, false, ticketId);
        return { ...note, ticketStatus: ticket.status, lastReadSequence: member.lastReadSequence,
            members: await this.members(noteId),
            ...await this.unread(noteId, actorId, member.lastReadSequence) };
    }

    private async members(noteId: string): Promise<NoteMemberView[]> {
        const memberships = await this.source.manager.find(TicketNoteMember, { where: { noteId } });
        const users = await this.source.manager.find(User, { where: { id: In(memberships.map(row => row.userId)) } });
        return users.map(user => ({ id: user.id, fullName: user.fullName, avatarUrl: user.avatarUrl }));
    }

    async candidates(ticketId: string, actorId: string, search = '') {
        const { ticket } = await this.access.assertHandler(ticketId, actorId);
        const users = await this.source.manager.find(User, { where: { isActive: true }, order: { fullName: 'ASC' } });
        const result: { id: string; fullName: string; role: string; avatarUrl: string }[] = [];
        for (const user of users) {
            if (search && !user.fullName.toLowerCase().includes(search.toLowerCase())) continue;
            try {
                if (resolveTicketViewerAccess(ticket, user) !== 'handler' || await isDraftHiddenFrom(this.source.manager, ticket, user)) continue;
                result.push({ id: user.id, fullName: user.fullName, role: user.role, avatarUrl: user.avatarUrl });
            } catch (error) {
                if (!(error instanceof NotFoundException) && !(error instanceof ForbiddenException)) throw error;
            }
        }
        return result;
    }

    async unread(noteId: string, actorId: string, through: number) {
        const messages = await this.source.manager.find(TicketNoteMessage, {
            where: { noteId, sequence: MoreThan(through) }, select: ['authorId', 'mentionedUserIds'],
        });
        const others = messages.filter(message => message.authorId !== actorId);
        return { hasUnread: others.length > 0, hasMention: others.some(message => message.mentionedUserIds.includes(actorId)) };
    }
}

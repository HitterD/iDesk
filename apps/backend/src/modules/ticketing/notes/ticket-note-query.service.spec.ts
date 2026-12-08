import { TicketNoteQueryService } from './ticket-note-query.service';
import { TicketNoteAccessService } from './ticket-note-access.service';
import { TicketNote } from './entities/ticket-note.entity';
import { TicketNoteMember } from './entities/ticket-note-member.entity';
import { TicketNoteMessage } from './entities/ticket-note-message.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { HandlingTeam, TicketStatus } from '../entities/ticket.entity';

describe('TicketNoteQueryService', () => {
    const actor = { id: 'a', role: UserRole.AGENT, siteId: 's', isActive: true };
    const ticket = { id: 't', handlingTeam: HandlingTeam.OPS_SUPPORT, siteId: 's', status: TicketStatus.IN_PROGRESS };
    it('returns only member notes and unread mentions without exposing other notes', async () => {
        const notes = [{ id: 'n', ticketId: 't', deletedAt: null }, { id: 'secret', ticketId: 't', deletedAt: null }];
        const member = { noteId: 'n', userId: 'a', lastReadSequence: 1 };
        const manager: any = {
            find: async (entity: any) => entity === TicketNoteMember ? [member]
                : entity === TicketNote ? notes : entity === TicketNoteMessage ? [
                    { noteId: 'n', authorId: 'b', sequence: 2, mentionedUserIds: ['a'] },
                ] : [],
            findOne: async (entity: any, options: any) => entity === User ? actor
                : entity === TicketNote ? notes.find(note => note.id === options.where.id)
                : entity === TicketNoteMember ? member : ticket,
        };
        const source: any = { manager };
        const service = new TicketNoteQueryService(source, new TicketNoteAccessService(source));
        const result = await service.list('t', 'a');
        expect(result.map(note => note.id)).toEqual(['n']);
        expect(result[0].hasUnread).toBe(true);
        expect(result[0].hasMention).toBe(true);
    });
    it('returns card metadata without the full document', async () => {
        const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
        const document = { type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [
            { type: 'tableHeader', content: [text('Hostname')] }] }] }] };
        const note = { id: 'n', ticketId: 't', createdById: 'a', title: 'Diagnosis', document, deletedAt: null };
        const member = { noteId: 'n', userId: 'a', lastReadSequence: 0 };
        const users = [{ ...actor, fullName: 'Andi', avatarUrl: 'x.png' }, { id: 'b', fullName: 'Budi', avatarUrl: '' }];
        const manager: any = {
            find: async (entity: any) => entity === TicketNoteMember ? [member, { noteId: 'n', userId: 'b' }]
                : entity === TicketNote ? [note] : entity === User ? users : [],
            findOne: async (entity: any) => entity === User ? actor : entity === TicketNote ? note
                : entity === TicketNoteMember ? member : entity === TicketNoteMessage ? null : ticket,
        };
        const source: any = { manager };
        const [card] = await new TicketNoteQueryService(source, new TicketNoteAccessService(source)).list('t', 'a');
        expect(card).not.toHaveProperty('document');
        expect(card).toMatchObject({ title: 'Diagnosis', previewText: 'Hostname', hasTable: true, memberCount: 2,
            createdBy: { id: 'a', fullName: 'Andi', avatarUrl: 'x.png' } });
    });
    it('falls back to the latest discussion message for the preview', async () => {
        const note = { id: 'n', ticketId: 't', createdById: 'a', title: '', document: { type: 'doc', content: [] }, deletedAt: null };
        const member = { noteId: 'n', userId: 'a', lastReadSequence: 0 };
        const manager: any = {
            find: async (entity: any) => entity === TicketNoteMember ? [member] : entity === TicketNote ? [note] : [],
            findOne: async (entity: any) => entity === User ? actor : entity === TicketNote ? note
                : entity === TicketNoteMember ? member : entity === TicketNoteMessage ? { content: '| PC |\n| --- |\n| RMW |' } : ticket,
        };
        const source: any = { manager };
        const [card] = await new TicketNoteQueryService(source, new TicketNoteAccessService(source)).list('t', 'a');
        expect(card).toMatchObject({ previewText: 'PC RMW', hasTable: false, createdBy: null });
    });
});

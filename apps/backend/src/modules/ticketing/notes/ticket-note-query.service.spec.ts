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

    it('searches full document text beyond 200 chars and discussion messages while respecting membership', async () => {
        const longDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `${'x'.repeat(260)} jar-rahasia` }] }] };
        const shortDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Awal catatan' }] }] };
        const notes = [
            { id: 'n1', ticketId: 't', createdById: 'a', title: 'Satu', document: longDoc, deletedAt: null },
            { id: 'n2', ticketId: 't', createdById: 'a', title: 'Dua', document: shortDoc, deletedAt: null },
            { id: 'secret', ticketId: 't', createdById: 'b', title: 'jar-rahasia', document: longDoc, deletedAt: null },
        ];
        const memberships = [
            { noteId: 'n1', userId: 'a', lastReadSequence: 0 },
            { noteId: 'n2', userId: 'a', lastReadSequence: 0 },
        ];
        const manager: any = {
            find: async (entity: any, opts: any) => {
                if (entity === TicketNoteMember) return memberships;
                if (entity === TicketNote) return notes;
                if (entity === TicketNoteMessage) {
                    const noteId = opts?.where?.noteId;
                    return noteId === 'n2' ? [{ noteId: 'n2', content: 'Temuan lama di diskusi: error-db-99', authorId: 'b', sequence: 1, mentionedUserIds: [] }] : [];
                }
                return [];
            },
            findOne: async (entity: any, opts: any) => {
                if (entity === User) return actor;
                if (entity === TicketNote) return notes.find(n => n.id === opts.where.id) ?? null;
                if (entity === TicketNoteMember) return memberships.find(m => m.noteId === opts.where.noteId) ?? null;
                if (entity === TicketNoteMessage) return null;
                return ticket;
            },
        };
        const service = new TicketNoteQueryService({ manager } as any, new TicketNoteAccessService({ manager } as any));
        const byDoc = await service.list('t', 'a', 'jar-rahasia');
        expect(byDoc.map(n => n.id)).toEqual(['n1']);
        expect(byDoc[0].matchedSearch).toBe(true);
        expect(byDoc[0]).not.toHaveProperty('document');

        const byChat = await service.list('t', 'a', 'error-db-99');
        expect(byChat.map(n => n.id)).toEqual(['n2']);
        expect(byChat[0].matchedSearch).toBe(true);
    });

    it('finds matching notes past the 100-item default limit when search is active', async () => {
        const allNotes = Array.from({ length: 101 }, (_, i) => ({
            id: `n-${i}`, ticketId: 't', createdById: 'a',
            title: i === 100 ? 'Catatan ke-101 target-101' : `Catatan ${i}`,
            document: { type: 'doc', content: [] }, deletedAt: null,
        }));
        const memberships = allNotes.map(n => ({ noteId: n.id, userId: 'a', lastReadSequence: 0 }));
        const manager: any = {
            find: async (entity: any, opts: any) => {
                if (entity === TicketNoteMember) return memberships;
                if (entity === TicketNote) return opts?.take ? allNotes.slice(0, opts.take) : allNotes;
                return [];
            },
            findOne: async (entity: any, opts: any) => {
                if (entity === User) return actor;
                if (entity === TicketNote) return allNotes.find(n => n.id === opts.where.id) ?? null;
                if (entity === TicketNoteMember) return memberships.find(m => m.noteId === opts.where.noteId) ?? null;
                if (entity === TicketNoteMessage) return null;
                return ticket;
            },
        };
        const service = new TicketNoteQueryService({ manager } as any, new TicketNoteAccessService({ manager } as any));
        expect(await service.list('t', 'a')).toHaveLength(100);
        const searched = await service.list('t', 'a', 'target-101');
        expect(searched.map(n => n.id)).toEqual(['n-100']);
    });
});

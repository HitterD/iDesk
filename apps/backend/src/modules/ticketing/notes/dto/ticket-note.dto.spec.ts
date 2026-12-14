import { validate } from 'class-validator';
import { CreateTicketNoteDto, SaveTicketNoteDto, PostTicketNoteMessageDto, RenameTicketNoteDto } from './ticket-note.dto';

describe('private note request validation', () => {
    it('rejects non UUID membership IDs and excessively long titles', async () => {
        const value = Object.assign(new CreateTicketNoteDto(), { title: 'x'.repeat(201), memberIds: ['invalid'] });
        expect((await validate(value)).map(error => error.property)).toEqual(expect.arrayContaining(['title', 'memberIds']));
    });
    it('rejects negative document versions', async () => {
        const value = Object.assign(new SaveTicketNoteDto(), { sessionId: 'invalid', expectedVersion: -1, document: {} });
        expect((await validate(value)).map(error => error.property)).toContain('expectedVersion');
    });
    it('rejects discussion requests without an idempotency ID', async () => {
        const value = Object.assign(new PostTicketNoteMessageDto(), { content: 'hi', mentionedUserIds: [], attachmentIds: [] });
        expect((await validate(value)).map(error => error.property)).toContain('clientRequestId');
    });
    it('limits renamed titles to 200 characters', async () => {
        expect(await validate(Object.assign(new RenameTicketNoteDto(), { title: 'x'.repeat(200) }))).toHaveLength(0);
        expect((await validate(Object.assign(new RenameTicketNoteDto(), { title: 'x'.repeat(201) }))).map(error => error.property)).toEqual(['title']);
    });
    it('accepts a wide GFM table message and explains the limit beyond the public reply size', async () => {
        const row = `| ${Array.from({ length: 12 }, (_, i) => `Kolom ${i}`).join(' | ')} |`;
        const table = [row, `|${' --- |'.repeat(12)}`, ...Array.from({ length: 40 }, () => row)].join('\n');
        const base = { clientRequestId: '6f1c1f36-1c4b-4b55-8d38-6f2d9c6f6d55', mentionedUserIds: [], attachmentIds: [] };
        expect(await validate(Object.assign(new PostTicketNoteMessageDto(), { ...base, content: table }))).toHaveLength(0);
        const [error] = await validate(Object.assign(new PostTicketNoteMessageDto(), { ...base, content: 'x'.repeat(50_001) }));
        expect(Object.values(error.constraints ?? {})[0]).toContain('Pecah tabel');
        expect(await validate(Object.assign(new PostTicketNoteMessageDto(), { ...base, content: 'x'.repeat(50_000) }))).toHaveLength(0);
    });
});

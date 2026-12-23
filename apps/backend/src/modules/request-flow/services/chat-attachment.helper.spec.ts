import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const MID = '0b6d3c4e-1111-4222-8333-444455550001';
const ALLOWED = { extensions: ['.pdf', '.jpg', '.jpeg', '.png'], maxBytes: 10 * 1024 * 1024 };

let root: string;
let helper: typeof import('./chat-attachment.helper');

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'idesk-uploads-'));
    process.env.UPLOAD_DIR = root;
    jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        helper = require('./chat-attachment.helper');
    });
    mkdirSync(join(root, 'tickets', TID), { recursive: true });
    writeFileSync(join(root, 'tickets', TID, 'form.pdf'), '%PDF-1.4 signed form');
    writeFileSync(join(root, 'tickets', TID, 'fake.pdf'), 'not a pdf');
    mkdirSync(join(root, 'request-scans'), { recursive: true });
    writeFileSync(join(root, 'request-scans', 'secret.pdf'), '%PDF-1.4 private');
});

afterAll(() => {
    delete process.env.UPLOAD_DIR;
    rmSync(root, { recursive: true, force: true });
});

function managerWith(message: Record<string, unknown> | null) {
    return {
        findOne: jest.fn(async (_entity: unknown, { where }: { where: { id: string; ticketId: string } }) => (message && where.id === MID && where.ticketId === TID ? message : null)),
    } as never;
}

const msg = (over: Record<string, unknown> = {}) => ({
    id: MID, ticketId: TID, deletedAt: null, isSystemMessage: false, sender: { fullName: 'Ive' },
    attachments: [`/uploads/tickets/${TID}/form.pdf`, `/uploads/tickets/${TID}/fake.pdf`, '/uploads/request-scans/secret.pdf', `/uploads/tickets/${TID}/../../request-scans/secret.pdf`],
    attachmentInfo: [{ path: `/uploads/tickets/${TID}/form.pdf`, name: 'VPN Ive TTD.pdf', size: 20, mime: 'application/pdf' }],
    ...over,
});

describe('loadChatAttachment', () => {
    it('finds a PDF sent in this ticket and copies it, leaving the chat copy as it was', async () => {
        const source = await helper.loadChatAttachment(managerWith(msg()), TID, MID, `/uploads/tickets/${TID}/form.pdf`, ALLOWED);
        expect(source).toMatchObject({ name: 'VPN Ive TTD.pdf', senderName: 'Ive' });
        const name = await helper.copyChatAttachment(source, join(root, 'request-scans'));
        expect(name).toMatch(/\.pdf$/);
        expect(readFileSync(join(root, 'request-scans', name), 'utf8')).toBe('%PDF-1.4 signed form');
        expect(readFileSync(join(root, 'tickets', TID, 'form.pdf'), 'utf8')).toBe('%PDF-1.4 signed form');
    });

    it('refuses a message of another ticket, a deleted one, and a path the message does not list', async () => {
        await expect(helper.loadChatAttachment(managerWith(msg()), 'other-ticket', MID, `/uploads/tickets/${TID}/form.pdf`, ALLOWED)).rejects.toThrow('Lampiran chat tidak ditemukan');
        await expect(helper.loadChatAttachment(managerWith(msg({ deletedAt: new Date() })), TID, MID, `/uploads/tickets/${TID}/form.pdf`, ALLOWED)).rejects.toThrow('Lampiran chat tidak ditemukan');
        await expect(helper.loadChatAttachment(managerWith(msg()), TID, MID, `/uploads/tickets/${TID}/other.pdf`, ALLOWED)).rejects.toThrow('Lampiran chat tidak ditemukan');
    });

    it('never reads outside the ticket upload folder, even when the message lists such a path', async () => {
        await expect(helper.loadChatAttachment(managerWith(msg()), TID, MID, '/uploads/request-scans/secret.pdf', ALLOWED)).rejects.toThrow('Lampiran chat tidak ditemukan');
        await expect(helper.loadChatAttachment(managerWith(msg()), TID, MID, `/uploads/tickets/${TID}/../../request-scans/secret.pdf`, ALLOWED)).rejects.toThrow('Lampiran chat tidak ditemukan');
    });

    it('checks the content, not just the name', async () => {
        await expect(helper.loadChatAttachment(managerWith(msg()), TID, MID, `/uploads/tickets/${TID}/fake.pdf`, ALLOWED)).rejects.toThrow('Berkas harus PDF, JPG, atau PNG');
    });
});

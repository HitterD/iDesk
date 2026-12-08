import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesDrawer } from './NotesDrawer';
import { isConfirmedNoteMessage } from './noteWorkspaceState';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api', () => ({ default: api }));
vi.mock('@/lib/socket', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('@/stores/useAuth', () => {
    const auth = { user: { id: 'me', fullName: 'Agen Saya', avatarUrl: '' } };
    return { useAuth: (select?: (s: typeof auth) => unknown) => (select ? select(auth) : auth) };
});

const summary = {
    id: 'n1', ticketId: 't', title: 'Catatan Uji', createdById: 'me', contentVersion: 1, eventSequence: 2,
    hasUnread: true, hasMention: false, members: [
        { id: 'me', fullName: 'Agen Saya' }, { id: 'ops', fullName: 'Agen Ops Dua' },
    ],
    memberCount: 2, previewText: 'Isi', hasTable: false,
    createdBy: { id: 'me', fullName: 'Agen Saya' }, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
};
const detail = {
    ...summary, ticketStatus: 'IN_PROGRESS',
    document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Isi' }] }] },
};

function renderDrawer() {
    const onOpenChange = vi.fn();
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NotesDrawer ticketId="t" userId="me" open onOpenChange={onOpenChange} />
    </QueryClientProvider>);
    return onOpenChange;
}

describe('NotesDrawer + MentionPicker + Discussion draft regression', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: [summary] };
            if (url === '/tickets/t/notes/n1') return { data: detail };
            if (url === '/tickets/t/notes/n1/messages') return { data: { messages: [], throughSequence: 0 } };
            return { data: [] };
        });
        api.post.mockResolvedValue({ data: {} });
    });

    it('Esc closes MentionPicker first, then guards the unsent discussion draft instead of discarding it', async () => {
        const user = userEvent.setup();
        const onOpenChange = renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        const composer = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });

        await user.type(composer, 'Tolong @');
        expect(await screen.findByRole('listbox', { name: 'Sebut anggota' })).toBeInTheDocument();

        // First Esc closes only MentionPicker without opening the unsaved guard or closing drawer.
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('listbox', { name: 'Sebut anggota' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(onOpenChange).not.toHaveBeenCalled();
        expect((composer as HTMLTextAreaElement).value).toBe('Tolong @');

        // Second Esc hits the discussion draft guard instead of discarding composer text.
        await user.keyboard('{Escape}');
        const dialog = screen.getByRole('alertdialog');
        expect(dialog).toHaveTextContent('Buang draf diskusi?');

        fireEvent.click(screen.getByRole('button', { name: 'Batal' }));
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect((screen.getByRole('textbox', { name: 'Tulis pesan diskusi' }) as HTMLTextAreaElement).value).toBe('Tolong @');

        // Confirming discard exits back to the notes list.
        await user.keyboard('{Escape}');
        fireEvent.click(screen.getByRole('button', { name: 'Buang perubahan' }));
        await waitFor(() => expect(screen.getByText('Catatan Internal')).toBeInTheDocument());
    });

    it('guards unsent attachment files and pasted table previews in Diskusi across tab switch and exit', async () => {
        renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        const fileInput = await screen.findByLabelText('Gambar diskusi');
        const file = new File(['png'], 'bukti.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [file] } });
        expect(screen.getByText('bukti.png')).toBeInTheDocument();

        // Switch to Dokumen tab and back: attachment draft survives and exit is still guarded.
        fireEvent.click(screen.getByRole('button', { name: 'Dokumen' }));
        fireEvent.click(screen.getByRole('button', { name: 'Semua catatan' }));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Buang draf diskusi?');
        fireEvent.click(screen.getByRole('button', { name: 'Buang perubahan' }));
        await waitFor(() => expect(screen.getByText('Catatan Internal')).toBeInTheDocument());

        // Open again and paste a table preview in Diskusi.
        fireEvent.click(screen.getByText('Catatan Uji'));
        const composer = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        fireEvent.paste(composer, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'PC\tIP\nA\t1' : '') } });
        expect(screen.getByText('Tabel 2 kolom × 1 baris')).toBeInTheDocument();

        act(() => { fireEvent.click(screen.getByRole('button', { name: 'Semua catatan' })); });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Buang draf diskusi?');
    });

    it('keeps MentionPicker behind Buang draf dialog on Esc, then closes MentionPicker first when topmost', async () => {
        const user = userEvent.setup();
        renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        const composer = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });

        await user.type(composer, 'Cek @');
        expect(await screen.findByRole('listbox', { name: 'Sebut anggota' })).toBeInTheDocument();

        // Open Buang draf dialog on top of the open MentionPicker.
        fireEvent.click(screen.getByRole('button', { name: 'Semua catatan' }));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Buang draf diskusi?');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Batal' })).toHaveFocus());

        // Esc must dismiss the topmost alertdialog first, keeping MentionPicker intact behind it.
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.getByRole('listbox', { name: 'Sebut anggota' })).toBeInTheDocument();

        // Now focus composer with no dialog above: Esc closes MentionPicker before workspace guard.
        composer.focus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('listbox', { name: 'Sebut anggota' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('preserves sending state, clientRequestId, and follow-up typing across draft-to-created first message send', async () => {
        let resolveMessage!: () => void;
        const sentMessages: { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }[] = [];
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: [] };
            if (url === '/tickets/t/notes/draft-1') return { data: { ...detail, id: 'draft-1', contentVersion: 0, hasUnread: false } };
            if (url === '/tickets/t/notes/draft-1/messages') return { data: { messages: sentMessages, throughSequence: sentMessages.length } };
            return { data: [] };
        });
        api.post.mockImplementation(async (url: string, body: { content?: string }) => {
            if (url === '/tickets/t/notes') return { data: { ...detail, id: 'draft-1', title: '', contentVersion: 0 } };
            if (url === '/tickets/t/notes/draft-1/messages') {
                return new Promise<{ data: object }>(resolve => {
                    resolveMessage = () => {
                        sentMessages.push({
                            id: 'm-1', authorId: 'me', content: body.content ?? '', sequence: 1,
                            createdAt: new Date().toISOString(), mentionedUserIds: [], attachmentIds: [],
                        });
                        resolve({ data: {} });
                    };
                });
            }
            return { data: {} };
        });

        const user = userEvent.setup();
        renderDrawer();
        fireEvent.click(await screen.findByRole('button', { name: /buat catatan baru/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Diskusi' }));
        const composer = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        await user.type(composer, 'Pesan pertama');

        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/draft-1/messages',
            expect.objectContaining({ content: 'Pesan pertama', clientRequestId: expect.any(String) })));

        // NoteWorkspace remounts NoteComposer into NoteDiscussion once detail loads; sending must stay locked.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Kirim pesan' })).toBeDisabled());
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));
        expect(api.post.mock.calls.filter(c => String(c[0]).endsWith('/messages'))).toHaveLength(1);

        // New typing while POST is in flight must not be wiped when the first message finishes.
        const activeComposer = screen.getByRole('textbox', { name: 'Tulis pesan diskusi' });
        await user.type(activeComposer, ' + susulan');
        await act(async () => { resolveMessage(); });

        await waitFor(() => expect(screen.getByText('Pesan pertama')).toBeInTheDocument());
        expect((screen.getByRole('textbox', { name: 'Tulis pesan diskusi' }) as HTMLTextAreaElement).value).toBe('Pesan pertama + susulan');
    });

    it('uses a new clientRequestId when retrying a failed/lost-response send after editing the draft', async () => {
        const byRequestId = new Map<string, { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }>();
        const sentMessages: { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }[] = [];
        let dropFirstResponse = true;
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: [summary] };
            if (url === '/tickets/t/notes/n1') return { data: { ...detail, hasUnread: false } };
            if (url === '/tickets/t/notes/n1/messages') return { data: { messages: [...sentMessages], throughSequence: sentMessages.length } };
            return { data: [] };
        });
        api.post.mockImplementation(async (url: string, body: { content?: string; clientRequestId?: string }) => {
            if (!url.endsWith('/messages')) return { data: {} };
            const reqId = body.clientRequestId!;
            const existing = byRequestId.get(reqId);
            if (existing) return { data: existing };
            const saved = {
                id: `m-${sentMessages.length + 1}`, authorId: 'me', content: body.content ?? '',
                sequence: sentMessages.length + 1, createdAt: new Date().toISOString(), mentionedUserIds: [], attachmentIds: [],
            };
            byRequestId.set(reqId, saved);
            sentMessages.push(saved);
            if (dropFirstResponse) {
                dropFirstResponse = false;
                throw new Error('network timeout');
            }
            return { data: saved };
        });

        const user = userEvent.setup();
        renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        fireEvent.click(screen.getByRole('button', { name: 'Diskusi' }));
        const composer = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        await user.type(composer, 'Pesan A');
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/belum terkirim/i));
        expect((composer as HTMLTextAreaElement).value).toBe('Pesan A');

        // User edits draft (changes text + pastes table) after lost response, then clicks Send again.
        await user.type(composer, ' + revisi');
        fireEvent.paste(composer, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'PC\tIP\nA\t1' : '') } });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));

        await waitFor(() => expect(screen.getByText(/Pesan A \+ revisi/)).toBeInTheDocument());
        const postCalls = api.post.mock.calls.filter(c => String(c[0]).endsWith('/messages'));
        expect(postCalls).toHaveLength(2);
        expect(postCalls[0][1].clientRequestId).not.toBe(postCalls[1][1].clientRequestId);
        expect(sentMessages.map(m => m.content)).toEqual([
            'Pesan A',
            'Pesan A + revisi\n\n| PC | IP |\n| --- | --- |\n| A | 1 |',
        ]);
    });

    it('reuses cached attachmentIds on unchanged retry, rotates clientRequestId for same-metadata replacement File, and never drops unconfirmed attachments', async () => {
        const byRequestId = new Map<string, { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }>();
        const sentMessages: { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }[] = [];
        let uploadSeq = 0;
        let failNextMessage = true;
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: [summary] };
            if (url === '/tickets/t/notes/n1') return { data: { ...detail, hasUnread: false } };
            if (url === '/tickets/t/notes/n1/messages') return { data: { messages: [...sentMessages], throughSequence: sentMessages.length } };
            return { data: [] };
        });
        api.post.mockImplementation(async (url: string, body: { content?: string; clientRequestId?: string; attachmentIds?: string[]; mentionedUserIds?: string[] }) => {
            if (url.endsWith('/attachments')) {
                uploadSeq += 1;
                return { data: { id: `att-${uploadSeq}` } };
            }
            if (!url.endsWith('/messages')) return { data: {} };
            const reqId = body.clientRequestId!;
            const existing = byRequestId.get(reqId);
            if (existing) return { data: existing };
            const saved = {
                id: `m-${sentMessages.length + 1}`, authorId: 'me', content: body.content ?? '',
                sequence: sentMessages.length + 1, createdAt: new Date().toISOString(),
                mentionedUserIds: body.mentionedUserIds ?? [], attachmentIds: body.attachmentIds ?? [],
            };
            byRequestId.set(reqId, saved);
            sentMessages.push(saved);
            if (failNextMessage) {
                failNextMessage = false;
                throw new Error('lost response');
            }
            return { data: saved };
        });

        renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        fireEvent.click(screen.getByRole('button', { name: 'Diskusi' }));
        const fileInput = await screen.findByLabelText('Gambar diskusi');

        const file1 = new File(['a'], 'foto.png', { type: 'image/png', lastModified: 1000 });
        fireEvent.change(fileInput, { target: { files: [file1] } });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/belum terkirim/i));
        expect(uploadSeq).toBe(1);

        // Unchanged retry reuses att-1 without re-uploading and keeps the same clientRequestId,
        // so first verify failing once more with a different File having identical metadata:
        const file2 = new File(['b'], 'foto.png', { type: 'image/png', lastModified: 1000 });
        fireEvent.click(screen.getByRole('button', { name: 'Hapus foto.png' }));
        fireEvent.change(fileInput, { target: { files: [file2] } });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));

        await waitFor(() => expect(sentMessages).toHaveLength(2));
        const msgCalls = api.post.mock.calls.filter(c => String(c[0]).endsWith('/messages'));
        expect(msgCalls).toHaveLength(2);
        expect(msgCalls[0][1].clientRequestId).not.toBe(msgCalls[1][1].clientRequestId);
        expect(sentMessages.map(m => m.attachmentIds)).toEqual([['att-1'], ['att-2']]);
        expect(uploadSeq).toBe(2);

        // Also verify confirmation rejects stale server attachmentIds/mentions (never drops replacement).
        expect(isConfirmedNoteMessage({ content: '', mentionedUserIds: [], attachmentIds: ['att-1'] },
            { content: '', mentionedUserIds: [], attachmentIds: ['att-2'] })).toBe(false);
        expect(isConfirmedNoteMessage({ content: 'halo', mentionedUserIds: ['u1'], attachmentIds: [] },
            { content: 'halo', mentionedUserIds: ['u2'], attachmentIds: [] })).toBe(false);
    });

    it('reuses uploaded attachmentIds without re-uploading when retrying an unchanged attachment send', async () => {
        let uploadSeq = 0;
        let failOnce = true;
        const sentMessages: { id: string; authorId: string; content: string; sequence: number; createdAt: string; mentionedUserIds: string[]; attachmentIds: string[] }[] = [];
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: [summary] };
            if (url === '/tickets/t/notes/n1') return { data: { ...detail, hasUnread: false } };
            if (url === '/tickets/t/notes/n1/messages') return { data: { messages: [...sentMessages], throughSequence: sentMessages.length } };
            return { data: [] };
        });
        api.post.mockImplementation(async (url: string, body: { content?: string; clientRequestId?: string; attachmentIds?: string[] }) => {
            if (url.endsWith('/attachments')) { uploadSeq += 1; return { data: { id: `att-${uploadSeq}` } }; }
            if (!url.endsWith('/messages')) return { data: {} };
            if (failOnce) { failOnce = false; throw new Error('timeout'); }
            const saved = { id: 'm-1', authorId: 'me', content: body.content ?? '', sequence: 1, createdAt: new Date().toISOString(), mentionedUserIds: [], attachmentIds: body.attachmentIds ?? [] };
            sentMessages.push(saved);
            return { data: saved };
        });

        renderDrawer();
        fireEvent.click(await screen.findByText('Catatan Uji'));
        fireEvent.click(screen.getByRole('button', { name: 'Diskusi' }));
        const fileInput = await screen.findByLabelText('Gambar diskusi');
        const file = new File(['img'], 'bukti.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [file] } });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/belum terkirim/i));
        fireEvent.click(screen.getByRole('button', { name: 'Kirim pesan' }));

        await waitFor(() => expect(sentMessages).toHaveLength(1));
        expect(uploadSeq).toBe(1);
        const msgCalls = api.post.mock.calls.filter(c => String(c[0]).endsWith('/messages'));
        expect(msgCalls).toHaveLength(2);
        expect(msgCalls[0][1].clientRequestId).toBe(msgCalls[1][1].clientRequestId);
        expect(msgCalls[1][1].attachmentIds).toEqual(['att-1']);
    });
});

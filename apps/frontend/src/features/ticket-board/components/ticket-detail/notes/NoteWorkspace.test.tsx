import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteWorkspace, type NoteWorkspaceHandle } from './NoteWorkspace';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api', () => ({ default: api }));
vi.mock('@/lib/socket', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('@/stores/useAuth', () => {
    const auth = { user: { id: 'me', fullName: 'Agen Saya' } };
    return { useAuth: (select?: (s: typeof auth) => unknown) => (select ? select(auth) : auth) };
});
vi.mock('./NoteDiscussion', () => ({ NoteDiscussion: () => <div>Diskusi</div> }));

const note = { id: 'n1', ticketId: 't', title: 'Diagnosis', createdById: 'me', contentVersion: 1, eventSequence: 0, hasUnread: false, hasMention: false,
    ticketStatus: 'IN_PROGRESS', members: [{ id: 'me', fullName: 'Agen Saya' }], updatedAt: new Date().toISOString(),
    document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Isi' }] }] } };

function renderWorkspace(noteId: string | null) {
    const onExit = vi.fn();
    const ref = createRef<NoteWorkspaceHandle>();
    render(<QueryClientProvider client={new QueryClient()}>
        <NoteWorkspace ref={ref} ticketId="t" userId="me" noteId={noteId} initialTab="doc" onExit={onExit} />
    </QueryClientProvider>);
    return { onExit, ref };
}

describe('NoteWorkspace', () => {
    beforeAll(() => {
        if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
            Range.prototype.getClientRects = (() => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} })) as unknown as Range['getClientRects'];
            Range.prototype.getBoundingClientRect = (() => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) })) as unknown as Range['getBoundingClientRect'];
        }
    });
    beforeEach(() => {
        vi.clearAllMocks();
        api.get.mockResolvedValue({ data: note });
        api.post.mockImplementation(async (url: string) => url === '/tickets/t/notes'
            ? { data: { ...note, id: 'new', title: 'Baru' } } : { data: { sessionId: 's', contentVersion: 1, document: note.document } });
        api.put.mockResolvedValue({ data: { contentVersion: 2 } });
        api.patch.mockResolvedValue({ data: { id: 'n1', title: 'Judul baru' } });
    });

    it('leaves an untouched draft without creating an empty note', () => {
        const { onExit, ref } = renderWorkspace(null);
        act(() => ref.current!.requestExit('list'));
        expect(onExit).toHaveBeenCalledWith('list');
        expect(api.post).not.toHaveBeenCalledWith('/tickets/t/notes', expect.anything());
    });

    it('creates the draft only when the user saves it', async () => {
        renderWorkspace(null);
        fireEvent.change(screen.getByRole('textbox', { name: 'Judul catatan' }), { target: { value: 'Baru' } });
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes', { title: 'Baru', memberIds: [] }));
    });

    it('asks Simpan / Buang / Batal before leaving with unsaved changes, and Batal (Esc) keeps editing', async () => {
        const { onExit, ref } = renderWorkspace('n1');
        const title = await screen.findByDisplayValue('Diagnosis');
        fireEvent.change(title, { target: { value: 'Diagnosis 2' } });
        act(() => ref.current!.requestExit('list'));
        const dialog = screen.getByRole('alertdialog');
        expect(dialog).toHaveTextContent('Simpan perubahan catatan?');
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(onExit).not.toHaveBeenCalled();
        expect(screen.getByDisplayValue('Diagnosis 2')).toBeInTheDocument();
    });

    it('discarding restores the saved title and leaves', async () => {
        const { onExit, ref } = renderWorkspace('n1');
        fireEvent.change(await screen.findByDisplayValue('Diagnosis'), { target: { value: 'Coret' } });
        act(() => ref.current!.requestExit('close'));
        fireEvent.click(screen.getByRole('button', { name: 'Buang perubahan' }));
        await waitFor(() => expect(onExit).toHaveBeenCalledWith('close'));
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('saving from the dialog renames the note through PATCH and then leaves', async () => {
        const { onExit, ref } = renderWorkspace('n1');
        fireEvent.change(await screen.findByDisplayValue('Diagnosis'), { target: { value: 'Judul baru' } });
        act(() => ref.current!.requestExit('list'));
        fireEvent.click(screen.getAllByRole('button', { name: 'Simpan' }).at(-1)!);
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/tickets/t/notes/n1', { title: 'Judul baru' }));
        await waitFor(() => expect(onExit).toHaveBeenCalledWith('list'));
    });

    it('detects a lease version conflict instead of overwriting v2 edits and preserves local draft', async () => {
        const v2Doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Edit anggota lain v2' }] }] };
        api.post.mockImplementation(async (url: string) => url.endsWith('/lease')
            ? { data: { sessionId: 's2', contentVersion: 2, document: v2Doc } }
            : { data: {} });
        renderWorkspace('n1');
        const docBox = await screen.findByRole('textbox', { name: 'Isi dokumen catatan' });
        await waitFor(() => expect(docBox).toHaveTextContent('Isi'));

        const editorEl = docBox as HTMLElement & { __tiptap?: unknown };
        expect(editorEl).toBeInTheDocument();
        // Trigger a real edit via TipTap ProseMirror paste/input transaction by dispatching textInput/beforeinput or paste
        fireEvent.paste(docBox, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'A\tB\n1\t2' : '') } });

        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/n1/lease/release', { sessionId: 's2' }));
        expect(screen.getByRole('alert')).toHaveTextContent(/diperbarui anggota lain/i);
        expect(docBox).toHaveTextContent('A');
        expect(api.put).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.put).not.toHaveBeenCalled());
        expect(docBox).toHaveTextContent('A');
    });

    it('keeps edits typed during an in-flight PUT dirty and unsaved until a follow-up save', async () => {
        let resolvePut!: (value: { data: { contentVersion: number } }) => void;
        let putCount = 0;
        let serverVersion = 1;
        let serverDoc = note.document;
        api.get.mockImplementation(async () => ({ data: { ...note, contentVersion: serverVersion, document: serverDoc } }));
        api.post.mockImplementation(async (url: string) => url.endsWith('/lease')
            ? { data: { sessionId: `s-${serverVersion}`, contentVersion: serverVersion, document: serverDoc } }
            : { data: {} });
        api.put.mockImplementation(async (_url: string, body: { document: typeof note.document }) => {
            putCount += 1;
            if (putCount === 1) {
                return new Promise<{ data: { contentVersion: number } }>(resolve => {
                    resolvePut = value => {
                        serverVersion = value.data.contentVersion;
                        serverDoc = body.document;
                        resolve(value);
                    };
                });
            }
            serverVersion = 3;
            serverDoc = body.document;
            return { data: { contentVersion: 3 } };
        });

        renderWorkspace('n1');
        const docBox = await screen.findByRole('textbox', { name: 'Isi dokumen catatan' });
        await waitFor(() => expect(docBox).toHaveTextContent('Isi'));

        fireEvent.paste(docBox, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'H1\tH2\nV1\tV2' : '') } });
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/n1/lease'));

        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));

        // Type/paste a second table while the first PUT is still pending
        fireEvent.paste(docBox, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'X1\tX2\nY1\tY2' : '') } });
        await act(async () => { resolvePut({ data: { contentVersion: 2 } }); });

        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Belum disimpan'));
        expect(docBox).toHaveTextContent('X1');
        expect(screen.getByRole('button', { name: 'Simpan' })).toBeEnabled();

        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
        expect(api.put.mock.calls[1][1]).toMatchObject({ expectedVersion: 2 });
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Tersimpan'));
    });

    it('binds draft baseVersion to 0 on create-on-invite and rejects saving over a parallel v1 edit', async () => {
        const createdNote = {
            ...note, id: 'invited-1', title: '', contentVersion: 0,
            members: [{ id: 'me', fullName: 'Agen Saya' }, { id: 'b', fullName: 'Budi' }],
            document: { type: 'doc', content: [] },
        };
        let serverVersion = 0;
        api.get.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes/candidates') return { data: [{ id: 'b', fullName: 'Budi' }] };
            return { data: { ...createdNote, contentVersion: serverVersion } };
        });
        api.post.mockImplementation(async (url: string) => {
            if (url === '/tickets/t/notes') return { data: createdNote };
            if (url.endsWith('/lease')) return { data: { sessionId: 's-b', contentVersion: serverVersion, document: createdNote.document } };
            return { data: {} };
        });

        const user = userEvent.setup();
        renderWorkspace(null);
        const docBox = await screen.findByRole('textbox', { name: 'Isi dokumen catatan' });
        fireEvent.paste(docBox, { clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? 'Lokal\tEdit\n1\t2' : '') } });

        // Creating the note via member invite binds editor base version to 0.
        await user.click(screen.getByTitle('Kelola akses'));
        await user.click(await screen.findByRole('button', { name: /Budi/ }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes', { title: '', memberIds: ['b'] }));

        // Meanwhile member B edits and advances the note on the server to v1.
        serverVersion = 1;

        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/invited-1/lease/release', { sessionId: 's-b' }));
        expect(api.put).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent(/diperbarui anggota lain/i);
        expect(docBox).toHaveTextContent('Lokal');
    });
});

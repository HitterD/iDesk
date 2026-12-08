import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
});

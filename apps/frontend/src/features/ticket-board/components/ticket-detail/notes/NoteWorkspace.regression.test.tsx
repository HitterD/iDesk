import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesDrawer } from './NotesDrawer';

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
});

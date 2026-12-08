import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteDiscussion } from './NoteDiscussion';
import type { TicketNote } from './types';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock('@/lib/api', () => ({ default: api }));

const note = {
    id: 'n', ticketId: 't', createdById: 'me', selectedSolutionMessageId: 'm1',
    members: [{ id: 'me', fullName: 'Agent SPJ' }, { id: 'ops', fullName: 'Agen Ops Dua' }],
} as unknown as TicketNote;
const messages = [
    { id: 'm1', authorId: 'me', content: 'Cek stok roller ya', sequence: 1, createdAt: '2026-10-31T02:00:00Z', mentionedUserIds: ['ops'], attachmentIds: [] },
    { id: 'm2', authorId: 'ops', content: 'Ada 2 di gudang', sequence: 2, createdAt: '2026-10-31T02:01:00Z', mentionedUserIds: [], attachmentIds: [] },
];
const renderDiscussion = (readonly = false) => render(<QueryClientProvider client={new QueryClient()}>
    <NoteDiscussion note={note} userId="me" readonly={readonly} refresh={() => {}} />
</QueryClientProvider>);

describe('NoteDiscussion chat', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        api.get.mockResolvedValue({ data: { messages, throughSequence: 2 } });
        api.post.mockResolvedValue({ data: {} });
    });

    it('places own messages on the right and others on the left like a chat', async () => {
        renderDiscussion();
        const own = (await screen.findByText('Cek stok roller ya')).closest('[data-direction]');
        const other = screen.getByText('Ada 2 di gudang').closest('[data-direction]');
        expect(own).toHaveAttribute('data-direction', 'out');
        expect(other).toHaveAttribute('data-direction', 'in');
        expect(screen.getByText('Agen Ops Dua')).toBeInTheDocument();
    });

    it('marks the selected solution on its bubble', async () => {
        renderDiscussion();
        await screen.findByText('Cek stok roller ya');
        expect(screen.getByText('Solusi dipakai')).toBeInTheDocument();
    });

    it('sends with Enter and keeps Shift+Enter for a new line', async () => {
        renderDiscussion();
        const box = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        fireEvent.change(box, { target: { value: 'Baik' } });
        fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
        expect(api.post).not.toHaveBeenCalledWith(expect.stringContaining('/messages'), expect.anything());
        fireEvent.keyDown(box, { key: 'Enter' });
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/n/messages',
            expect.objectContaining({ content: 'Baik', mentionedUserIds: [] })));
    });

    it('turns an @ name pick into a mention sent with the message', async () => {
        renderDiscussion();
        const box = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        fireEvent.change(box, { target: { value: 'Tolong @Ag', selectionStart: 10 } });
        fireEvent.click(await screen.findByRole('option', { name: /Agen Ops Dua/ }));
        expect((box as HTMLTextAreaElement).value).toBe('Tolong @Agen Ops Dua ');
        fireEvent.keyDown(box, { key: 'Enter' });
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/n/messages',
            expect.objectContaining({ mentionedUserIds: ['ops'] })));
    });

    it('offers marking another message as the solution from its action toolbar', async () => {
        api.put.mockResolvedValue({ data: {} });
        renderDiscussion();
        const row = (await screen.findByText('Ada 2 di gudang')).closest('[data-direction]') as HTMLElement;
        fireEvent.click(within(row).getByRole('button', { name: 'Jadikan solusi' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/tickets/t/notes/n/solution', { messageId: 'm2' }));
    });

    it('keeps a closed note discussion read only', async () => {
        renderDiscussion(true);
        await screen.findByText('Cek stok roller ya');
        expect(screen.queryByRole('textbox', { name: 'Tulis pesan diskusi' })).not.toBeInTheDocument();
        expect(screen.getByText(/hanya dapat dibaca/i)).toBeInTheDocument();
    });

    it('previews a pasted Sheets table and sends it with the intro text as a GFM table', async () => {
        renderDiscussion();
        const box = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        fireEvent.change(box, { target: { value: 'Hasil cek:' } });
        fireEvent.paste(box, { clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? 'PC\tStatus\nRMW-014\tOK\nRMW-021\tError' : '') } });
        expect(screen.getByText('Tabel 2 kolom × 2 baris')).toBeInTheDocument();
        expect((box as HTMLTextAreaElement).value).toBe('Hasil cek:');
        fireEvent.keyDown(box, { key: 'Enter' });
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t/notes/n/messages', expect.objectContaining({
            content: 'Hasil cek:\n\n| PC | Status |\n| --- | --- |\n| RMW-014 | OK |\n| RMW-021 | Error |' })));
    });

    it('removing the pasted table keeps the typed text', async () => {
        renderDiscussion();
        const box = await screen.findByRole('textbox', { name: 'Tulis pesan diskusi' });
        fireEvent.change(box, { target: { value: 'Tolong cek' } });
        fireEvent.paste(box, { clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? 'A\tB\n1\t2' : '') } });
        fireEvent.click(screen.getByRole('button', { name: 'Hapus tabel dari pesan' }));
        expect(screen.queryByText(/Tabel 2 kolom/)).not.toBeInTheDocument();
        expect((box as HTMLTextAreaElement).value).toBe('Tolong cek');
    });

    it('renders a GFM table message as a sheet in the bubble', async () => {
        api.get.mockResolvedValue({ data: { messages: [{ ...messages[1], id: 'm3', content: 'Rekap:\n\n| PC | Status |\n| --- | --- |\n| RMW-014 | OK |' }], throughSequence: 2 } });
        renderDiscussion();
        const table = await screen.findByRole('table');
        expect(within(table).getByRole('columnheader', { name: 'PC' })).toBeInTheDocument();
        expect(within(table).getByText('RMW-014')).toBeInTheDocument();
        expect(screen.getByText('Rekap:')).toBeInTheDocument();
        expect(table.closest('[data-direction]')).toHaveClass('has-table');
    });
});

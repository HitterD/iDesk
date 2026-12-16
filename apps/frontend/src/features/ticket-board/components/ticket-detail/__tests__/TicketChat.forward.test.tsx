import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TicketChat } from '../TicketChat';
import type { TicketDetail } from '../types';

const AGENT = { id: 'agent-1', role: 'AGENT', fullName: 'RM BAGASTYO' };

const api = vi.hoisted(() => ({
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
}));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: AGENT }) }));
vi.mock('@/lib/api', () => ({ default: api }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const USER_SENDER = { id: 'user-1', fullName: 'DEWI LESTARI', role: 'USER' };
const message = (id: string, content: string, extra: object = {}) => ({
    id, content, createdAt: '2026-11-02T07:00:00Z', isSystemMessage: false, attachments: [], sender: USER_SENDER, reactions: [], ...extra,
});
const ticket = (messages: object[]) => ({
    id: 't-1', ticketNumber: 'TKT-2412', title: 'Folder home', description: 'Tidak bisa buka folder', status: 'IN_PROGRESS',
    priority: 'MEDIUM', createdAt: '2026-11-01T04:00:00Z', updatedAt: '2026-11-01T06:00:00Z', viewerAccess: 'handler',
    user: { id: 'user-1', fullName: 'DEWI LESTARI' }, messages,
}) as unknown as TicketDetail;

const renderChat = (t: TicketDetail) => render(
    <QueryClientProvider client={new QueryClient()}>
        <TicketChat ticket={t} isConnected onSendMessage={vi.fn(() => Promise.resolve())} onImageClick={vi.fn()} />
    </QueryClientProvider>,
);
const TARGETS = [
    { id: 't-1', ticketNumber: 'TKT-2412', title: 'Folder home', status: 'IN_PROGRESS' },
    { id: 't-2', ticketNumber: 'TKT-2419', title: 'Printer lantai 3', status: 'OPEN' },
    { id: 't-3', ticketNumber: 'TKT-2398', title: 'Sudah ditutup', status: 'CLOSED' },
];
const row = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;

describe('TicketChat forward and stickers', () => {
    beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
    beforeEach(() => {
        vi.clearAllMocks();
        // Ticket search answers a page, mention lists and the rest (canned responses...) answer arrays.
        api.get.mockImplementation((url: string) => {
            if (url.endsWith('/mention-candidates')) return Promise.resolve({ data: [{ id: 'u-9', fullName: 'Budi Santoso', avatarUrl: null }] });
            if (url === '/tickets/paginated') return Promise.resolve({ data: { data: TARGETS } });
            return Promise.resolve({ data: [] });
        });
        api.post.mockResolvedValue({ data: {} });
    });

    it('forwards a message to another ticket with its origin, a mention and a note', async () => {
        const user = userEvent.setup();
        renderChat(ticket([message('a', 'Mohon cek kabel LAN')]));
        await user.click(within(row('a')).getByRole('button', { name: 'Teruskan' }));
        const dialog = await screen.findByRole('dialog', { name: 'Teruskan pesan' });
        // The open ticket itself and closed tickets are not offered.
        const target = await within(dialog).findByRole('button', { name: /TKT-2419/ });
        expect(within(dialog).queryByRole('button', { name: /TKT-2412/ })).not.toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: /TKT-2398/ })).not.toBeInTheDocument();
        await user.click(target);
        await user.type(within(dialog).getByRole('textbox', { name: 'Sebut orang di tiket tujuan' }), 'bud');
        await user.click(await within(dialog).findByRole('button', { name: 'Sebut Budi Santoso' }));
        await user.type(within(dialog).getByRole('textbox', { name: 'Catatan untuk tiket tujuan' }), 'Mirip kasus ini');
        await user.click(within(dialog).getByRole('button', { name: 'Teruskan ke 1 tiket' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/tickets/t-2/reply', expect.any(FormData), expect.anything()));
        const form = api.post.mock.calls[0][1] as FormData;
        expect(form.get('content')).toBe('↪ Diteruskan dari #TKT-2412 · Dewi Lestari\n> Mohon cek kabel LAN\n\n@Budi Santoso Mirip kasus ini');
        expect(form.get('mentionedUserIds')).toBe(JSON.stringify(['u-9']));
        expect(form.get('isInternal')).toBe('false');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Teruskan pesan' })).not.toBeInTheDocument());
    });

    it('shows a forwarded message with where it came from', () => {
        renderChat(ticket([message('a', '↪ Diteruskan dari #TKT-2398 · Budi\n> Panduan akses Synology\n\nCoba ini ya')]));
        expect(within(row('a')).getByText('Diteruskan dari #TKT-2398 · Budi')).toBeInTheDocument();
        expect(within(row('a')).getByText('Panduan akses Synology')).toBeInTheDocument();
        expect(within(row('a')).getByText('Coba ini ya')).toBeInTheDocument();
    });

    it('draws any single emoji as a sticker, but not an emoji inside text', () => {
        renderChat(ticket([message('a', '🙏'), message('b', 'Oke 👍', { createdAt: '2026-11-02T07:01:00Z' })]));
        expect(within(row('a')).getByRole('img', { name: 'Sticker 🙏' })).toHaveAttribute('data-motion', 'wiggle');
        expect(within(row('b')).queryByRole('img', { name: /^Sticker/ })).not.toBeInTheDocument();
    });

    it('offers every emoji for reactions through "Emoji lainnya"', async () => {
        api.put.mockResolvedValue({ data: [{ emoji: '🔥', count: 1, userIds: ['agent-1'], userNames: ['RM BAGASTYO'] }] });
        const user = userEvent.setup();
        renderChat(ticket([message('a', 'Printer sudah normal')]));
        await user.click(within(row('a')).getByRole('button', { name: 'Tambah reaksi' }));
        await user.click(await screen.findByRole('button', { name: 'Emoji lainnya' }));
        await user.type(screen.getByRole('searchbox', { name: 'Cari emoji' }), 'api');
        await user.click(await screen.findByRole('button', { name: 'Mantap' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/tickets/t-1/messages/a/reaction', { emoji: '🔥' }));
    });
});

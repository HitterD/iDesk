import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TicketChat } from '../TicketChat';
import type { TicketDetail } from '../types';

vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1', role: 'USER', fullName: 'Rina Contoh' } }) }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const makeTicket = () => ({
    id: 't-ef-1',
    ticketNumber: '301226-UJI-0008',
    title: 'Akses VPN',
    description: 'Perlu akses VPN uji',
    status: 'RESOLVED',
    priority: 'MEDIUM',
    ticketType: 'EFORM_REQUEST',
    createdAt: '2026-12-30T07:00:00Z',
    updatedAt: '2026-12-30T07:26:00Z',
    user: { id: 'user-1', fullName: 'Rina Contoh' },
    messages: [
        {
            id: 'm-ful-1',
            content: 'Akses diberikan',
            createdAt: '2026-12-30T07:10:00Z',
            isSystemMessage: true,
            attachments: [],
            systemEvent: {
                eformRequest: { id: 'ef-1', code: '#UJI88A3', formType: 'VPN', phase: 'FULFILLED' },
                actor: { name: 'Darma ICT' },
            },
        },
        {
            id: 'm-issue',
            content: 'Akses belum berfungsi',
            createdAt: '2026-12-30T07:15:00Z',
            isSystemMessage: true,
            attachments: [],
            systemEvent: {
                eformRequest: { id: 'ef-1', code: '#UJI88A3', formType: 'VPN', phase: 'ISSUE_REPORTED' },
                actor: { name: 'Rina Contoh' },
            },
        },
        {
            id: 'm-ful-2',
            content: 'Akses diberikan ulang',
            createdAt: '2026-12-30T07:26:00Z',
            isSystemMessage: true,
            attachments: [],
            systemEvent: {
                eformRequest: { id: 'ef-1', code: '#UJI88A3', formType: 'VPN', phase: 'FULFILLED' },
                actor: { name: 'Darma ICT' },
            },
        },
    ],
}) as unknown as TicketDetail;

const renderChat = (ictNote?: string) => render(
    <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
            <TicketChat
                ticket={makeTicket()}
                isConnected
                ictNote={ictNote}
                onSendMessage={vi.fn(() => Promise.resolve())}
                onImageClick={vi.fn()}
            />
        </MemoryRouter>
    </QueryClientProvider>,
);

describe('TicketChat Catatan ICT placement', () => {
    beforeAll(() => {
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(cleanup);

    it('renders exactly one IctNoteCard directly after the latest FULFILLED event', () => {
        renderChat('DAFT-UJI\n10.99.0.10');
        const cards = screen.getAllByTestId('ict-note-card');
        expect(cards).toHaveLength(1);
        expect(cards[0]).toHaveClass('ict-note-card--chat');
        const prev = cards[0].previousElementSibling;
        expect(prev?.getAttribute('data-system-event')).toBe('m-ful-2');
    });

    it('renders no IctNoteCard when ictNote is omitted (e.g. Atasan/GM or ticket without note)', () => {
        renderChat(undefined);
        expect(screen.queryByTestId('ict-note-card')).toBeNull();
    });
});

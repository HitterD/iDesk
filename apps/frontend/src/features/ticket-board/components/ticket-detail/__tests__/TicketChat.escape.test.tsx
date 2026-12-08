import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TicketChat } from '../TicketChat';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useEscapeBackToList } from '../../../hooks/useEscapeBackToList';
import type { TicketDetail } from '../types';

vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'agent-1', role: 'AGENT', fullName: 'RM BAGASTYO' } }),
}));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const requester = { id: 'user-1', fullName: 'SHANNON STEPHANIE LIMAWAN' };
const ticket = {
    id: 't-1',
    ticketNumber: '061026-GEN-0001',
    title: 'Judul',
    description: 'Deskripsi',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    category: 'HARDWARE',
    createdAt: '2026-10-06T04:00:00Z',
    updatedAt: '2026-10-06T06:00:00Z',
    user: requester,
    messages: [
        { id: 'm-1', content: 'Halo', createdAt: '2026-10-06T05:06:00Z', isSystemMessage: false, attachments: [], sender: requester },
    ],
} as unknown as TicketDetail;

/** The page's Esc wiring as BentoLayout + BentoTicketDetailPage compose it. */
const Page = () => {
    useKeyboardShortcuts();
    useEscapeBackToList(null);
    return <TicketChat ticket={ticket} isConnected onSendMessage={vi.fn(() => Promise.resolve())} onImageClick={vi.fn()} />;
};
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderPage = () =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter initialEntries={[{ pathname: '/tickets/t-1', state: { from: '/tickets/list?status=OPEN' } }]}>
                <Where />
                <Routes>
                    <Route path="/tickets/:id" element={<Page />} />
                    <Route path="*" element={null} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );

const composer = () => screen.getByRole('textbox', { name: 'Balas ke pemohon…' }) as HTMLTextAreaElement;
const where = () => screen.getByTestId('where').textContent;

describe('Esc ladder in the chat page', () => {
    beforeAll(() => {
        Element.prototype.scrollIntoView = vi.fn();
    });
    afterEach(cleanup);

    it('cancels the quote first, then keeps the draft on blur, then leaves an empty composer', () => {
        renderPage();
        fireEvent.click(within(document.querySelector('[data-message-id="m-1"]') as HTMLElement).getByRole('button', { name: 'Balas' }));
        const input = composer();
        input.focus();
        fireEvent.change(input, { target: { value: 'draft saya' } });

        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screen.queryByText(/^Membalas/)).not.toBeInTheDocument();
        expect(where()).toBe('/tickets/t-1');

        input.focus();
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(document.activeElement).not.toBe(input);
        expect(composer().value).toBe('draft saya');
        expect(where()).toBe('/tickets/t-1');

        fireEvent.change(composer(), { target: { value: '' } });
        composer().focus();
        fireEvent.keyDown(composer(), { key: 'Escape' });
        expect(where()).toBe('/tickets/list');
    });

    it('does not leave the page while a dialog is open over an empty composer', () => {
        renderPage();
        composer().focus();
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
        fireEvent.keyDown(composer(), { key: 'Escape' });
        expect(where()).toBe('/tickets/t-1');
    });
});

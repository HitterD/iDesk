import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HeaderSearch } from '../HeaderSearch';
import { useSearchMenuStore } from '../searchMenuStore';

const apiGet = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ default: { get: apiGet } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'agent-1', role: 'AGENT' } }) }));
vi.mock('@/features/seasonal/ChristmasDecor', () => ({ ChristmasOrnaments: () => null }));

function Where() {
    const location = useLocation();
    return <output data-testid="where">{location.pathname + location.search}</output>;
}

const renderSearch = () =>
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={['/dashboard']}>
                <HeaderSearch />
                <Routes><Route path="*" element={<Where />} /></Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );

const results = {
    tickets: [
        { id: 't1', ticketNumber: '081226-FIN-0001', title: 'Printer macet', status: 'TODO', priority: 'LOW' },
        { id: 't2', ticketNumber: '081226-FIN-0002', title: 'Printer warna', status: 'TODO', priority: 'LOW' },
    ],
    users: [{ id: 'u1', fullName: 'Ani Wijaya', email: 'ani@x.id', employeeId: 'SJA-77123', department: 'Finance' }],
    articles: [{ id: 'a1', title: 'Cara reset printer' }],
};

async function typeAndWait(text: string) {
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: text } });
    // Wait for the group heading: matched words inside a name are split by <mark>.
    await waitFor(() => expect(screen.getByText('Orang')).toBeInTheDocument(), { timeout: 2000 });
    return box;
}

describe('HeaderSearch', () => {
    beforeEach(() => {
        localStorage.clear();
        apiGet.mockReset();
        apiGet.mockResolvedValue({ data: results });
        useSearchMenuStore.setState({ items: [{ key: 'tickets', label: 'IT Support Tickets', path: '/tickets/list', group: 'Tiket' }] });
    });

    it('asks the server for tickets, people and articles, and groups the answer', async () => {
        renderSearch();
        await typeAndWait('printer');
        expect(apiGet.mock.calls[0][0]).toContain('/search?q=printer');
        expect(apiGet.mock.calls[0][0]).toContain('scope=users');
        expect(screen.getByText('Tiket')).toBeInTheDocument();
        expect(screen.getByText('Orang')).toBeInTheDocument();
        expect(screen.getByText(/Lihat semua tiket untuk/)).toBeInTheDocument();
    });

    it('Enter opens the full ticket list with the query when no number matches exactly', async () => {
        renderSearch();
        const box = await typeAndWait('printer');
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(screen.getByTestId('where')).toHaveTextContent('/tickets/list?q=printer');
    });

    it('Enter opens the ticket whose number was typed exactly', async () => {
        renderSearch();
        const box = await typeAndWait('#081226-FIN-0002');
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(screen.getByTestId('where')).toHaveTextContent('/tickets/t2');
    });

    it('arrow keys move through the options and Enter picks the highlighted one', async () => {
        renderSearch();
        const box = await typeAndWait('ani');
        // tickets (2), menu (0), articles (1), people (1): the person is the 4th option.
        for (let i = 0; i < 4; i += 1) fireEvent.keyDown(box, { key: 'ArrowDown' });
        expect(box.getAttribute('aria-activedescendant')).toBeTruthy();
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(screen.getByTestId('where')).toHaveTextContent('/tickets/list?req=u1');
    });

    it('shows menu pages before typing and closes on Esc', () => {
        renderSearch();
        const box = screen.getByRole('combobox');
        act(() => box.focus());
        expect(screen.getByText('IT Support Tickets')).toBeInTheDocument();
        fireEvent.keyDown(box, { key: 'Escape' });
        expect(box).toHaveAttribute('aria-expanded', 'false');
        expect(box).not.toHaveFocus();
    });
});

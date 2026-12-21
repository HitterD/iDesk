import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi, describe, it, expect } from 'vitest';
import api from '@/lib/api';
import { BentoWebDevTicketsPage } from '../BentoWebDevTicketsPage';

const useWebDevTicketsSpy = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(() => Promise.resolve({ data: [] })),
        post: vi.fn(() => Promise.resolve({ data: {} })),
        patch: vi.fn(() => Promise.resolve({ data: {} })),
    },
}));

vi.mock('@/features/ticket-board/hooks/useWebDevTickets', () => ({
    useWebDevTickets: (params: unknown) => {
        useWebDevTicketsSpy(params);
        return ({
        data: {
            data: [
                {
                    id: 'web-1',
                    ticketNumber: 'W-101',
                    title: 'Web Portal Bug',
                    description: 'Button not clickable',
                    status: 'TODO',
                    priority: 'HIGH',
                    category: 'WEB_DEV_REQUEST',
                    createdAt: '2026-08-31T00:00:00Z',
                    updatedAt: '2026-08-31T00:00:00Z',
                    user: { id: 'u-1', fullName: 'Alice Developer', email: 'alice@example.com' },
                },
            ],
            meta: { total: 1, page: 1, limit: 20, totalPages: 1, hasNextPage: false, hasPrevPage: false },
        },
        isLoading: false,
        isFetching: false,
        isError: false,
        refetch: vi.fn(),
    });
    },
}));

vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({
        user: { role: 'AGENT_ORACLE', fullName: 'Oracle Agent' },
        isAuthenticated: true,
    }),
}));

vi.mock('@/hooks/useTicketSocket', () => ({
    useTicketListSocket: vi.fn(() => ({ isConnected: true })),
}));
// The Kanban view reads the shared socket; without this it dials a real server that is not there.
vi.mock('@/lib/socket', () => ({ useSocket: () => ({ isConnected: true }) }));

describe('BentoWebDevTicketsPage', () => {
    it('renders Web Developer Request page header and action buttons', () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );

        expect(screen.getByText('Web Developer Request')).toBeInTheDocument();
        // Single CTA: create lives in the topbar / mobile FAB, never in the queue header.
        expect(screen.queryByRole('button', { name: 'Buat Tiket Baru' })).not.toBeInTheDocument();
        expect(screen.queryByText(/berdasarkan halaman yang dimuat/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Semua' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTitle('Kanban Board')).toBeInTheDocument();
    });

    it('card sort and select-all/row selection drive the existing queue state', () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={qc}><MemoryRouter><BentoWebDevTicketsPage /></MemoryRouter></QueryClientProvider>);
        fireEvent.change(screen.getByLabelText('Urutkan tiket'), { target: { value: 'priority' } });
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'priority', sortOrder: 'DESC' }));
        fireEvent.click(screen.getByRole('button', { name: 'Ubah arah urutan: menurun' }));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'priority', sortOrder: 'ASC' }));
        const all = screen.getByRole('checkbox', { name: 'Pilih semua tiket di halaman ini' });
        // Card and desktop layouts both render in jsdom; [0] is the card checkbox.
        const row = screen.getAllByRole('checkbox', { name: 'Pilih tiket W-101' })[0];
        fireEvent.click(all);
        expect(row).toBeChecked();
        fireEvent.click(row);
        expect(all).not.toBeChecked();
        fireEvent.click(row);
        expect(all).toBeChecked();
    });

    it('renders Kanban board when ?view=kanban query param is set', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/tickets/web-developer?view=kanban']}>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );

        expect(await screen.findByRole('region', { name: 'Kanban tiket' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Tampilan Kanban' })).toHaveAttribute('aria-current', 'page');
    });
    it('"Saya Buat" asks the server for my tickets in this queue', () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );

        const button = screen.getByRole('button', { name: /Saya Buat/ });
        expect(button).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(button);

        expect(button).toHaveAttribute('aria-pressed', 'true');
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ createdByMe: true, assignedToMe: false }));
    });

    it('"Tugas Saya" is filtered on the server', () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/?filter=assigned_to_me']}>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );

        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ assignedToMe: true, createdByMe: false }));
    });

    it('Overdue and Critical cards open their tickets, like IT Support', async () => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.startsWith('/tickets/queue-stats')
                ? { total: 40, open: 7, inProgress: 21, waitingVendor: 3, resolved: 9, overdue: 0, critical: 2 }
                : [],
        }));
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );
        await waitFor(() => expect(vi.mocked(api.get)).toHaveBeenCalledWith('/tickets/queue-stats?queue=web-dev'));

        // A zero card still opens its (empty) list.
        fireEvent.click(screen.getByText('Overdue'));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ overdue: true, status: '', priority: '' }));
        expect(screen.getByText('Overdue').closest('[role="button"]')).toHaveAttribute('aria-pressed', 'true');

        fireEvent.click(screen.getByText('Critical'));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ overdue: false, status: 'TODO,IN_PROGRESS,WAITING_VENDOR', priority: 'CRITICAL' }));

        fireEvent.click(screen.getByText('Total'));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ overdue: false, status: '', priority: '' }));
    });

    it('sorts by the SLA column on the server, nearest deadline first', () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter>
                    <BentoWebDevTicketsPage />
                </MemoryRouter>
            </QueryClientProvider>
        );

        fireEvent.click(screen.getByRole('button', { name: /^Urutkan menurut SLA/ }));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'sla', sortOrder: 'ASC', page: 1 }));
        fireEvent.click(screen.getByRole('button', { name: /^Urutkan menurut SLA/ }));
        expect(useWebDevTicketsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'sla', sortOrder: 'DESC' }));
    });
});

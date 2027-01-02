import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import api from '@/lib/api';
import { BentoAdminAgentsPage } from '../BentoAdminAgentsPage';

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn((url: string) => {
            if (url.startsWith('/users/agents/stats')) return Promise.resolve({ data: { summary: {}, agents: [] } });
            if (url.startsWith('/sites/active')) return Promise.resolve({ data: [] });
            if (url.startsWith('/departments')) return Promise.resolve({ data: [] });
            if (url.startsWith('/permissions')) return Promise.resolve({ data: [] });
            if (url.startsWith('/users')) return Promise.resolve({ data: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1, hasNextPage: false, hasPrevPage: false } } });
            return Promise.resolve({ data: {} });
        }),
        post: vi.fn(() => Promise.resolve({ data: {} })),
        patch: vi.fn(() => Promise.resolve({ data: {} })),
        delete: vi.fn(() => Promise.resolve({ data: {} })),
    },
}));

vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'admin-1', role: 'ADMIN', siteId: null } }),
}));

vi.mock('../../components/OnboardingTutorial', () => ({
    OnboardingTutorial: () => null,
    shouldShowOnboarding: () => false,
}));

describe('BentoAdminAgentsPage (characterization)', () => {
    const renderPage = (initialUrl = '/') => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(
            <MemoryRouter initialEntries={[initialUrl]}>
                <QueryClientProvider client={qc}>
                    <BentoAdminAgentsPage />
                </QueryClientProvider>
            </MemoryRouter>
        );
    };

    it('renders header and primary actions', async () => {
        renderPage();
        expect(await screen.findByText('Pengguna & Agent')).toBeInTheDocument();
        expect(screen.getAllByText('Tambah user').length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: 'Kelola data' })).toBeInTheDocument();
    });

    it('renders stat cards on the Kinerja Agent tab', async () => {
        renderPage('/?tab=kinerja');
        expect(await screen.findByText('Total Agents')).toBeInTheDocument();
        expect(screen.getByText('Active (In Progress)')).toBeInTheDocument();
        expect(screen.getByText('Resolved (Month)')).toBeInTheDocument();
    });

    it('renders empty state when no users', async () => {
        renderPage();
        expect(await screen.findByText('Tidak ada user di tampilan ini')).toBeInTheDocument();
    });

    it('renders performance panel when agents exist', async () => {
        (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
            if (url.startsWith('/users/agents/stats')) return Promise.resolve({ data: { summary: {}, agents: [{ id: 'a1', fullName: 'Budi', email: 'b@x.com', role: 'AGENT', site: { code: 'JKT', name: 'Jakarta', id: 's1' }, openTickets: 1, inProgressTickets: 0, resolvedThisWeek: 0, resolvedThisMonth: 2, slaCompliance: 95, appraisalPoints: 0, activeWorkloadPoints: 0 }] } });
            if (url.startsWith('/sites/active')) return Promise.resolve({ data: [{ code: 'JKT', name: 'Jakarta', id: 's1' }] });
            if (url.startsWith('/departments')) return Promise.resolve({ data: [] });
            if (url.startsWith('/permissions')) return Promise.resolve({ data: [] });
            if (url.startsWith('/users')) return Promise.resolve({ data: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1, hasNextPage: false, hasPrevPage: false } } });
            return Promise.resolve({ data: {} });
        });
        renderPage('/?tab=kinerja');
        expect(await screen.findByText('Agent Cards')).toBeInTheDocument();
    });

    it('allows toggling hide/unhide on Agent Cards', async () => {
        (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
            if (url.startsWith('/users/agents/stats')) return Promise.resolve({ data: { summary: {}, agents: [{ id: 'a1', fullName: 'Budi Agent', email: 'b@x.com', role: 'AGENT', site: { code: 'JKT', name: 'Jakarta', id: 's1' }, openTickets: 1, inProgressTickets: 0, resolvedThisWeek: 0, resolvedThisMonth: 2, slaCompliance: 95, appraisalPoints: 0, activeWorkloadPoints: 0 }] } });
            if (url.startsWith('/sites/active')) return Promise.resolve({ data: [{ code: 'JKT', name: 'Jakarta', id: 's1' }] });
            if (url.startsWith('/departments')) return Promise.resolve({ data: [] });
            if (url.startsWith('/permissions')) return Promise.resolve({ data: [] });
            if (url.startsWith('/users')) return Promise.resolve({ data: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1, hasNextPage: false, hasPrevPage: false } } });
            return Promise.resolve({ data: {} });
        });
        renderPage('/?tab=kinerja');
        expect(await screen.findByText('Agent Cards')).toBeInTheDocument();
        expect(screen.getByText('Hide')).toBeInTheDocument();
    });

    it('opens on the Pengguna tab with one search box for name, email or NIK', async () => {
        renderPage();
        expect(await screen.findByRole('searchbox', { name: 'Cari nama, email, atau NIK' })).toBeInTheDocument();
        expect(screen.queryByText('Total Agents')).toBeNull();
    });

    it('sends a NIK search with the active status filter after typing stops', async () => {
        const get = api.get as ReturnType<typeof vi.fn>;
        renderPage();
        const box = await screen.findByRole('searchbox', { name: 'Cari nama, email, atau NIK' });
        get.mockClear();
        fireEvent.change(box, { target: { value: '00000024' } });
        await waitFor(() => {
            const urls = get.mock.calls.map(([url]) => String(url));
            expect(urls.some((url) => url.startsWith('/users?') && url.includes('search=00000024') && url.includes('status=active'))).toBe(true);
        });
    });

    it('hides account buttons on the Kinerja Agent tab', async () => {
        renderPage('/?tab=kinerja');
        expect(await screen.findByText('Total Agents')).toBeInTheDocument();
        expect(screen.queryByText('Tambah user')).toBeNull();
        expect(screen.queryByRole('searchbox', { name: 'Cari nama, email, atau NIK' })).toBeNull();
    });
});

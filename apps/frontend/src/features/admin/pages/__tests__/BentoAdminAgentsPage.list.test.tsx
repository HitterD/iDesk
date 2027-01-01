import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { User } from '@/types/admin.types';
import { BentoAdminAgentsPage } from '../BentoAdminAgentsPage';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'ADMIN', siteId: null } }) }));
vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null }));
vi.mock('../../components/OnboardingTutorial', () => ({ OnboardingTutorial: () => null, shouldShowOnboarding: () => false }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const ROWS = [{ id: 'u1', fullName: 'CONTOH SATU', email: 'u1@x.test', role: 'USER', createdAt: '2026-01-01', isActive: true } as User];
const COUNTS = { active: 40, staff: 7, 'preset-mismatch': 2, 'never-logged-in': 5, 'stale-login': 0, inactive: 3 };

const serve = (rows: (params: URLSearchParams) => User[]) => vi.mocked(api.get).mockImplementation((url: string) => {
    if (!url.startsWith('/users?')) return Promise.resolve({ data: [] });
    const params = new URL(url, 'http://x.test').searchParams;
    const data = rows(params);
    return Promise.resolve({ data: { data, meta: {
        total: data.length * 40, page: Number(params.get('page')), limit: 50, totalPages: 3, hasNextPage: true, hasPrevPage: false, segmentCounts: COUNTS,
    } } });
});
const listCalls = () => vi.mocked(api.get).mock.calls.map(([url]) => url).filter((url) => url.startsWith('/users?')).map((url) => new URL(url, 'http://x.test').searchParams);
const lastList = () => Object.fromEntries(listCalls().at(-1) ?? []);
const renderPage = (url = '/') => render(
    <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BentoAdminAgentsPage /></QueryClientProvider>
    </MemoryRouter>,
);

beforeEach(() => {
    vi.clearAllMocks();
    serve(() => ROWS);
});

describe('user list', () => {
    it('opens a quick view with its count and asks the server for that group', async () => {
        renderPage();
        const view = await screen.findByRole('button', { name: /Preset tidak cocok\s*2/ });
        await userEvent.click(view);
        await waitFor(() => expect(lastList()).toMatchObject({ status: 'active', segment: 'preset-mismatch', page: '1' }));
        expect(view).toHaveAttribute('aria-pressed', 'true');
    });

    it('sorts on the server, starting with the latest login', async () => {
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Login terakhir' }));
        await waitFor(() => expect(lastList()).toMatchObject({ sortBy: 'lastActiveAt', sortOrder: 'DESC' }));
        await userEvent.click(screen.getByRole('button', { name: 'Login terakhir' }));
        await waitFor(() => expect(lastList()).toMatchObject({ sortBy: 'lastActiveAt', sortOrder: 'ASC' }));
    });

    it('jumps to a typed page and stays within the last one', async () => {
        renderPage();
        const box = await screen.findByLabelText('Lompat ke halaman');
        await userEvent.clear(box);
        await userEvent.type(box, '9{Enter}');
        await waitFor(() => expect(lastList()).toMatchObject({ page: '3' }));
    });

    it('points an empty search to the deactivated accounts', async () => {
        serve((params) => (params.get('status') === 'inactive' ? ROWS : []));
        renderPage('/?q=contoh');
        expect(await screen.findByText('“contoh” tidak ditemukan di sini')).toBeInTheDocument();
        expect(screen.getByText('Ada 3 hasil yang akunnya nonaktif.')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Tampilkan yang nonaktif' }));
        await waitFor(() => expect(lastList()).toMatchObject({ status: 'inactive', search: 'contoh' }));
        expect(await screen.findByRole('button', { name: 'CONTOH SATU' })).toBeInTheDocument();
    });

    it('jumps to the search box with /', async () => {
        renderPage();
        await screen.findByRole('button', { name: 'CONTOH SATU' });
        await userEvent.keyboard('/');
        expect(screen.getByRole('searchbox')).toHaveFocus();
        expect(screen.getByRole('searchbox')).toHaveValue('');
    });

    it('exports with the filters of the list', async () => {
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
        renderPage('/?group=stale&role=USER&site=AAA');
        await screen.findByRole('button', { name: 'CONTOH SATU' });
        await userEvent.click(screen.getByRole('button', { name: 'Kelola data' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: /Export user/ }));
        const dialog = await screen.findByRole('dialog', { name: 'Export user' });
        expect(within(dialog).getByText('Tidak login 90+ hari, site AAA, User')).toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Export 40 user' }));
        const call = vi.mocked(api.get).mock.calls.map(([url]) => url).find((url) => url.startsWith('/users/export?'));
        expect(Object.fromEntries(new URL(call ?? '', 'http://x.test').searchParams)).toEqual({
            format: 'xlsx', fields: 'email,fullName,role,siteCode,isActive', status: 'active', segment: 'stale-login', role: 'USER', site: 'AAA',
        });
        vi.unstubAllGlobals();
    });
});

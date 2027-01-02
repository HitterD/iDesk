import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { hasOpenOverlay } from '@/lib/escapeLayers';
import type { User } from '@/types/admin.types';
import { BentoAdminAgentsPage } from '../BentoAdminAgentsPage';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'ADMIN', siteId: null } }) }));
vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null }));
vi.mock('../../components/OnboardingTutorial', () => ({ OnboardingTutorial: () => null, shouldShowOnboarding: () => false }));

interface ToastOptions { action: { label: string; onClick: () => void } }
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const QUIET = { skipToast: true };
const SITES = [{ id: 's-1', code: 'AAA', name: 'Contoh A' }, { id: 's-2', code: 'BBB', name: 'Contoh B' }];
const person = (id: string, fullName: string, over: Partial<User> = {}): User =>
    ({ id, fullName, email: `${id}@x.test`, employeeId: id.toUpperCase(), role: 'USER', createdAt: '2026-01-01', isActive: true, site: SITES[0], ...over });
const PAGE_1 = [person('me', 'AKU SENDIRI', { role: 'ADMIN' }), person('u1', 'CONTOH SATU'), person('u2', 'CONTOH DUA')];
const PAGE_2 = [person('u3', 'CONTOH TIGA')];

const serveLists = (url: string) => {
    if (url.startsWith('/sites/active')) return { data: SITES };
    if (!url.startsWith('/users?')) return { data: [] };
    const page = new URL(url, 'http://x.test').searchParams.get('page') ?? '1';
    return { data: { data: page === '1' ? PAGE_1 : PAGE_2, meta: { total: 4, page: Number(page), limit: 3, totalPages: 2, hasNextPage: page === '1', hasPrevPage: page !== '1' } } };
};

const renderPage = () => render(
    <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BentoAdminAgentsPage /></QueryClientProvider>
    </MemoryRouter>,
);
const check = async (name: string) => userEvent.click(await screen.findByRole('checkbox', { name: `Pilih ${name}` }));
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const names = (dialog: HTMLElement) => within(dialog).getAllByRole('listitem').map((li) => li.textContent);

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockImplementation((url: string) => Promise.resolve(serveLists(url)));
    vi.mocked(api.post).mockResolvedValue({ data: { success: true, updated: 99 } });
    vi.mocked(api.patch).mockResolvedValue({ data: {} });
});

describe('bulk actions on the user list', () => {
    it('keeps a selection across pages and names the people who are not on screen before changing them', async () => {
        renderPage();
        await check('CONTOH SATU');
        await click('Halaman berikutnya');
        await check('CONTOH TIGA');
        expect(screen.getByText('2 dipilih')).toBeInTheDocument();

        await click('1 tidak tampil di sini');
        expect(names(screen.getByRole('dialog'))).toEqual([expect.stringMatching(/^CONTOH SATU · NIK U1Tidak tampil/), expect.stringMatching(/^CONTOH TIGA · NIK U3Keluarkan/)]);
        await click('Keluarkan CONTOH SATU');
        await click('Selesai');
        expect(screen.getByText('1 dipilih')).toBeInTheDocument();
    });

    it('deactivates only the accounts the dialog lists as changing, and can undo it', async () => {
        renderPage();
        await check('AKU SENDIRI');
        await check('CONTOH SATU');
        await check('CONTOH DUA');
        await click('Nonaktifkan');
        const dialog = screen.getByRole('dialog', { name: 'Nonaktifkan 2 user?' });
        expect(names(dialog)).toContainEqual(expect.stringContaining('Dilewati: Akunmu sendiri'));
        expect(api.post).not.toHaveBeenCalled();

        await click('Nonaktifkan 2 user');
        expect(api.post).toHaveBeenCalledWith('/users/bulk-status', { userIds: ['u1', 'u2'], isActive: false }, QUIET);
        await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('2 user dinonaktifkan dan tidak bisa login.', expect.anything()));
        await waitFor(() => expect(screen.queryByText(/dipilih$/)).toBeNull());

        const [, options] = toasts.success.mock.calls[0] as [string, ToastOptions];
        options.action.onClick();
        await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/users/bulk-status', { userIds: ['u1', 'u2'], isActive: true }, QUIET));
    });

    it('reports who failed by name and keeps only them selected', async () => {
        vi.mocked(api.patch).mockImplementation((url: string) => (url.includes('/u2')
            ? Promise.reject({ response: { data: { message: 'Terlalu banyak permintaan' } } })
            : Promise.resolve({ data: {} })));
        renderPage();
        await check('CONTOH SATU');
        await check('CONTOH DUA');
        // The column head has the same name, so look in the bar.
        await userEvent.click(within(screen.getByRole('region', { name: 'Aksi untuk user yang dipilih' })).getByRole('button', { name: 'Site' }));
        await userEvent.selectOptions(screen.getByLabelText('Site baru'), 's-2');
        await click('Pindahkan 2 user');
        await waitFor(() => expect(toasts.warning).toHaveBeenCalledWith('1 berhasil, 1 gagal: CONTOH DUA. Terlalu banyak permintaan', expect.anything()));
        expect(await screen.findByText('1 dipilih')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Pilih CONTOH DUA' })).toBeChecked();
    });

    it('asks for a typed word before deleting and offers deactivating instead', async () => {
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Aksi lain untuk CONTOH SATU' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: /Hapus permanen/ }));
        const confirm = await screen.findByRole('button', { name: 'Hapus permanen' });
        expect(confirm).toBeDisabled();
        await userEvent.type(screen.getByLabelText('Ketik HAPUS untuk melanjutkan'), 'hapus');
        expect(confirm).toBeEnabled();

        await click('Nonaktifkan saja');
        expect(screen.getByRole('dialog', { name: 'Nonaktifkan CONTOH SATU?' })).toBeInTheDocument();
        await click('Nonaktifkan 1 user');
        expect(api.patch).toHaveBeenCalledWith('/users/u1/status', { isActive: false }, QUIET);
        expect(api.post).not.toHaveBeenCalled();
    });

    it('has no shortcut that selects or deletes users', async () => {
        renderPage();
        await check('CONTOH SATU');
        (document.activeElement as HTMLElement).blur();
        await userEvent.keyboard('{Control>}{Delete}{/Control}{Control>}{Shift>}A{/Shift}{/Control}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByText('1 dipilih')).toBeInTheDocument();
        // No closed dialog left in the page: that would also switch off the shortcuts of the app shell (`/`, `?`).
        expect(hasOpenOverlay()).toBe(false);
    });
});

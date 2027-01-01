import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePresenceStore } from '@/hooks/usePresence';
import type { User } from '@/types/admin.types';
import { UnifiedUserTable } from './UnifiedUserTable';

vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null }));
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn() } }));

const DAY_MS = 24 * 60 * 60 * 1000;
const baseUser = { id: 'u1', fullName: 'Agent Test', email: 'test@example.com', role: 'AGENT', isActive: true, site: { id: 's', code: 'AAA', name: 'A' } } as User;

const ADMIN = { presets: [], currentUserId: 'me', savingIds: new Set<string>(), onChangeRole: vi.fn(), onChangePreset: vi.fn(), onManagePresets: vi.fn() };
const renderTable = (users: User[], over: Partial<Parameters<typeof UnifiedUserTable>[0]> = {}) =>
    render(<UnifiedUserTable users={users} onOpen={vi.fn()} searchQuery="" onEdit={vi.fn()} onDelete={vi.fn()} onSetActive={vi.fn()} onResetPassword={vi.fn()}
        selectedIds={new Set()} onToggleSelection={vi.fn()} onSelectAll={vi.fn()} sort="fullName" sortDirection="ASC" onSort={vi.fn()} {...over} />);
const openMenu = () => userEvent.click(screen.getByRole('button', { name: 'Aksi lain untuk Agent Test' }));

describe('UnifiedUserTable', () => {
    beforeEach(() => {
        toastSuccess.mockClear();
        usePresenceStore.getState().reset();
    });

    it('keeps every row action in the menu, which phones show too', async () => {
        const onResetPassword = vi.fn();
        renderTable([baseUser], { onResetPassword, access: ADMIN });
        expect(screen.getByRole('button', { name: 'Aksi lain untuk Agent Test' }).closest('.res-hide-m')).toBeNull();
        await openMenu();
        expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit profil', 'Reset password', 'Nonaktifkan', 'Hapus permanen…']);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Reset password' }));
        expect(onResetPassword).toHaveBeenCalledWith(baseUser);
    });

    it('leaves out what the server refuses to anyone but an admin', async () => {
        renderTable([baseUser]);
        await openMenu();
        expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Reset password']);
    });

    it('opens the account from its name', async () => {
        const onOpen = vi.fn();
        renderTable([baseUser], { onOpen });
        await userEvent.click(screen.getByRole('button', { name: 'Agent Test' }));
        expect(onOpen).toHaveBeenCalledWith(baseUser);
    });

    it('copies the NIK from the row menu', async () => {
        const user = { ...baseUser, employeeId: '00000024' } as User;
        renderTable([user]);
        await openMenu();
        const writeText = vi.fn(() => Promise.resolve());
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        await userEvent.click(screen.getByRole('menuitem', { name: 'Salin NIK' }));
        expect(writeText).toHaveBeenCalledWith('00000024');
        await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('NIK 00000024 disalin'));
    });

    it('marks accounts without a NIK and deactivated accounts, also on a phone', () => {
        renderTable([{ ...baseUser, employeeId: null, isActive: false } as unknown as User]);
        expect(screen.getByText(/Tanpa NIK/)).toBeInTheDocument();
        expect(screen.getByText('Nonaktif').closest('.res-hide-m')).toBeNull();
    });

    it.each([[true, 'Nonaktifkan', false], [false, 'Aktifkan', true]])('offers the other status in the row menu (active: %s)', async (isActive, label, next) => {
        const onSetActive = vi.fn();
        const user = { ...baseUser, isActive } as User;
        renderTable([user], { onSetActive, access: ADMIN });
        await openMenu();
        await userEvent.click(await screen.findByRole('menuitem', { name: label }));
        expect(onSetActive).toHaveBeenCalledWith(user, next);
    });

    it('shows role and preset as text only without access controls', () => {
        renderTable([baseUser]);
        const row = screen.getAllByRole('row')[1];
        expect(within(row).queryByRole('button', { name: /^Role/ })).toBeNull();
        expect(within(row).getByText('Tanpa preset')).toBeInTheDocument();
    });

    it.each<[string | undefined, string]>([
        [undefined, 'Belum pernah'],
        [new Date().toISOString(), 'Hari ini'],
        [new Date(Date.now() - 120 * DAY_MS).toISOString(), '120 hari lalu'],
    ])('says when the account last logged in (%#)', (lastActiveAt, text) => {
        renderTable([{ ...baseUser, lastActiveAt } as User]);
        expect(screen.getByText((_, el) => el?.classList.contains('mg-u-last') === true)).toHaveTextContent(text);
    });

    it('says Online for a connected user', () => {
        usePresenceStore.getState().setOnlineUserIds(['u1']);
        renderTable([baseUser]);
        expect(screen.getByText(/Online/)).toBeInTheDocument();
    });

    it('sorts by a column head and announces the order', async () => {
        const onSort = vi.fn();
        renderTable([baseUser], { onSort, sort: 'lastActiveAt', sortDirection: 'DESC' });
        expect(screen.getByRole('columnheader', { name: 'Login terakhir' })).toHaveAttribute('aria-sort', 'descending');
        expect(screen.getByRole('columnheader', { name: 'Pengguna' })).toHaveAttribute('aria-sort', 'none');
        await userEvent.click(screen.getByRole('button', { name: 'Role' }));
        expect(onSort).toHaveBeenCalledWith('access');
    });

    it('shows a partly checked page as mixed', () => {
        renderTable([baseUser, { ...baseUser, id: 'u2', fullName: 'Lain' } as User], { selectedIds: new Set(['u1']) });
        expect(screen.getByRole('checkbox', { name: 'Pilih semua user di halaman ini' })).toBePartiallyChecked();
    });
});

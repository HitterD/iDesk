import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnifiedUserTable } from './UnifiedUserTable';
import type { User } from '@/types/admin.types';

vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null, PresenceBadge: () => null }));
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn() } }));

const baseUser = { id: 'u1', fullName: 'Agent Test', email: 'test@example.com', role: 'AGENT', isActive: true } as User;

const renderTable = (users: User[], handlers: Partial<Record<'onEdit' | 'onDelete' | 'onSetActive' | 'onResetPassword', ReturnType<typeof vi.fn>>> = {}) =>
    render(<UnifiedUserTable users={users} searchQuery="" onEdit={handlers.onEdit ?? vi.fn()} onDelete={handlers.onDelete ?? vi.fn()}
        onSetActive={handlers.onSetActive ?? vi.fn()} onResetPassword={handlers.onResetPassword ?? vi.fn()} selectedIds={new Set()} onToggleSelection={vi.fn()} onSelectAll={vi.fn()} />);

describe('UnifiedUserTable', () => {
    beforeEach(() => toastSuccess.mockClear());

    it('keeps password reset, edit and the extra actions reachable on mobile rows', () => {
        const reset = vi.fn();
        renderTable([baseUser], { onResetPassword: reset });
        const button = screen.getByRole('button', { name: 'Reset password Agent Test' });
        expect(button.closest('.res-hide-m')).toBeNull();
        expect(screen.getByRole('button', { name: 'Edit Agent Test' }).closest('.res-hide-m')).toBeNull();
        expect(screen.getByRole('button', { name: 'Aksi lain untuk Agent Test' }).closest('.res-hide-m')).toBeNull();
        fireEvent.click(button);
        expect(reset).toHaveBeenCalledWith(baseUser);
    });

    it('shows the NIK under the name and copies it with one click', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        Object.assign(navigator, { clipboard: { writeText } });
        renderTable([{ ...baseUser, employeeId: '00000024' } as User]);
        fireEvent.click(screen.getByRole('button', { name: 'Salin NIK 00000024' }));
        expect(writeText).toHaveBeenCalledWith('00000024');
        await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('NIK 00000024 disalin'));
    });

    it('marks accounts without a NIK', () => {
        renderTable([{ ...baseUser, employeeId: null } as unknown as User]);
        expect(screen.getByText('Tanpa NIK')).toBeInTheDocument();
    });

    it.each([[true, 'Nonaktifkan', false], [false, 'Aktifkan', true]])('offers the other status in the row menu (active: %s)', async (isActive, label, next) => {
        const onSetActive = vi.fn();
        const user = { ...baseUser, isActive } as User;
        renderTable([user], { onSetActive });
        await userEvent.click(screen.getByRole('button', { name: 'Aksi lain untuk Agent Test' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: label }));
        expect(onSetActive).toHaveBeenCalledWith(user, next);
    });

    it('shows role and preset as text only, with no inline editor', () => {
        renderTable([baseUser]);
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(screen.getByText('Tanpa preset')).toBeInTheDocument();
    });
});

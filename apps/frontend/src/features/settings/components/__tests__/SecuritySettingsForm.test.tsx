import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import api from '@/lib/api';
import { PASSWORD_CHANGED_MESSAGE, SecuritySettingsForm } from '../SecuritySettingsForm';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { post: vi.fn() } }));

function renderForm() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return render(<QueryClientProvider client={client}><SecuritySettingsForm /></QueryClientProvider>);
}

describe('SecuritySettingsForm', () => {
    beforeEach(() => vi.clearAllMocks());
    it('shows and hides the password with the eye button', async () => {
        renderForm();
        const current = screen.getByLabelText('Kata sandi saat ini');
        expect(current).toHaveAttribute('type', 'password');
        const toggles = screen.getAllByRole('button', { name: 'Tampilkan kata sandi' });
        await userEvent.click(toggles[0]);
        expect(current).toHaveAttribute('type', 'text');
        expect(screen.getByRole('button', { name: 'Sembunyikan kata sandi' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('changes the password and explains that every device signs in again', async () => {
        vi.mocked(api.post).mockResolvedValue({ data: { success: true } });
        renderForm();
        await userEvent.type(screen.getByLabelText('Kata sandi saat ini'), 'Lama12345');
        await userEvent.type(screen.getByLabelText('Kata sandi baru'), 'BaruSekali123');
        await userEvent.type(screen.getByLabelText('Ulangi kata sandi baru'), 'BaruSekali123');
        await userEvent.click(screen.getByRole('button', { name: 'Ganti kata sandi' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/change-password', { currentPassword: 'Lama12345', newPassword: 'BaruSekali123' }));
        expect(toast.success).toHaveBeenCalledWith(PASSWORD_CHANGED_MESSAGE, expect.anything());
    });

    it('keeps the password rules', async () => {
        renderForm();
        await userEvent.type(screen.getByLabelText('Kata sandi saat ini'), 'Lama12345');
        await userEvent.type(screen.getByLabelText('Kata sandi baru'), 'pendek');
        await userEvent.type(screen.getByLabelText('Ulangi kata sandi baru'), 'beda');
        await userEvent.click(screen.getByRole('button', { name: 'Ganti kata sandi' }));
        expect(await screen.findByText('Kata sandi tidak cocok')).toBeInTheDocument();
        expect(api.post).not.toHaveBeenCalled();
    });
});

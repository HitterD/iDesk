import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { EmailOutboxGroup } from '../EmailOutboxGroup';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mocked = api as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
const renderGroup = () => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <EmailOutboxGroup />
    </QueryClientProvider>,
);

describe('EmailOutboxGroup', () => {
    beforeEach(() => {
        mocked.get.mockReset();
        mocked.post.mockReset();
    });

    it('shows what is waiting and failing, with the last error', async () => {
        mocked.get.mockResolvedValue({ data: { waiting: 3, failed: 2, lastError: 'connect ETIMEDOUT', lastErrorAt: new Date().toISOString(), otherMail: { waiting: 1, failed: 0 } } });
        renderGroup();
        expect(await screen.findByText('connect ETIMEDOUT')).toBeInTheDocument();
        expect(screen.getByText(/menunggu dicoba lagi/)).toBeInTheDocument();
        expect(screen.getByText(/Email lain/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kirim ulang semua' })).toBeEnabled();
    });

    it('sends everything again on request', async () => {
        mocked.get.mockResolvedValue({ data: { waiting: 0, failed: 2, lastError: 'x', lastErrorAt: null, otherMail: null } });
        mocked.post.mockResolvedValue({ data: { notifications: 2, otherMail: 0 } });
        renderGroup();
        const button = screen.getByRole('button', { name: 'Kirim ulang semua' });
        await waitFor(() => expect(button).toBeEnabled());
        fireEvent.click(button);
        await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/settings/mail/outbox/resend'));
    });

    it('says all is sent and disables the button when nothing is left', async () => {
        mocked.get.mockResolvedValue({ data: { waiting: 0, failed: 0, lastError: null, lastErrorAt: null, otherMail: null } });
        renderGroup();
        expect(await screen.findByText(/Semua email sudah terkirim/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kirim ulang semua' })).toBeDisabled();
    });
});

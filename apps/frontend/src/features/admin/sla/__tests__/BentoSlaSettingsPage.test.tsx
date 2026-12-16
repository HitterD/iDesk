import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { BentoSlaSettingsPage } from '../../pages/BentoSlaSettingsPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/slaCountdown', () => ({ invalidateSlaClock: vi.fn() }));

const configs = [
    { id: 'low', priority: 'LOW', resolutionTimeMinutes: 5400, responseTimeMinutes: 1080, businessHoursOnly: true },
    { id: 'crit', priority: 'CRITICAL', resolutionTimeMinutes: 2160, responseTimeMinutes: 240, businessHoursOnly: true },
];
const hours = { id: 'bh', name: 'Default', isDefault: true, workDays: [1, 2, 3, 4, 5], startTime: 480, endTime: 1020, timezone: 'Asia/Jakarta',
    holidays: ['2025-12-25', '2027-01-01'], startFormatted: '08:00', endFormatted: '17:00' };

function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(<QueryClientProvider client={client}><BentoSlaSettingsPage /></QueryClientProvider>);
}

describe('BentoSlaSettingsPage', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url === '/sla-config' ? configs : hours }));
        vi.mocked(api.patch).mockReset().mockResolvedValue({ data: {} });
        vi.mocked(api.put).mockReset().mockResolvedValue({ data: {} });
    });

    it('lists priorities in severity order with their saved targets', async () => {
        renderPage();
        const rows = await screen.findAllByRole('rowheader');
        expect(rows.map((r) => r.textContent)).toEqual(['Blocker', 'Low']);
        expect(screen.getByLabelText('Penyelesaian, angka', { selector: '#sla-low-res' })).toHaveValue('10');
        expect(screen.getByText('= 90 jam kerja')).toBeInTheDocument();
        expect(screen.queryByText('Ada perubahan yang belum disimpan')).not.toBeInTheDocument();
    });

    it('saves every changed row and the working hours with one press', async () => {
        const user = userEvent.setup();
        renderPage();
        const resp = await screen.findByLabelText('Respon awal, angka', { selector: '#sla-critical-resp' });
        await user.clear(resp);
        await user.type(resp, '2');
        await user.click(screen.getByRole('button', { name: 'Sab' }));
        expect(screen.getByText('Belum disimpan')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/sla-config/crit', { responseTimeMinutes: 120, resolutionTimeMinutes: 2160, businessHoursOnly: true }));
        expect(api.patch).toHaveBeenCalledTimes(1);
        expect(api.put).toHaveBeenCalledWith('/business-hours', { workDays: [1, 2, 3, 4, 5, 6], startTime: 480, endTime: 1020, timezone: 'Asia/Jakarta' });
    });

    it('does not save a response target longer than the resolution target', async () => {
        const user = userEvent.setup();
        renderPage();
        const resp = await screen.findByLabelText('Respon awal, angka', { selector: '#sla-critical-resp' });
        await user.clear(resp);
        await user.type(resp, '900');
        expect(screen.getByRole('alert')).toHaveTextContent('Tidak boleh lebih lama dari penyelesaian');
        await user.click(screen.getByRole('button', { name: 'Simpan' }));
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('folds holidays of past years', async () => {
        renderPage();
        const past = (await screen.findByText('1 hari, sudah lewat')).closest('details')!;
        expect(past).not.toHaveAttribute('open');
        expect(within(screen.getByRole('region', { name: 'Hari libur 2027' })).getByText(/1 Jan/)).toBeInTheDocument();
    });
});

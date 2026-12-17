import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { toast } from 'sonner';
import { AccessExpiryTab } from '../tabs/AccessExpiryTab';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

const item = (over: Record<string, unknown> = {}) => ({
    eformId: 'ef-1', ticketId: 't-1', kind: 'VPN', requesterName: 'Andi Pratama', department: 'QC', startDate: '2025-12-01', endDate: '2026-11-27',
    group: 'soon', daysLeft: 4, ...over,
});
const COUNTS = { soon: 1, expired: 1, active: 2, permanent: 3 };

function renderTab(path = '/devices-access/akses') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AccessExpiryTab today="2026-11-23" /></MemoryRouter></QueryClientProvider>);
}

describe('AccessExpiryTab', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset(); vi.mocked(api.post).mockReset(); vi.mocked(toast.success).mockReset();
        vi.mocked(api.get).mockImplementation(async (_url: string, config?: { params?: { group?: string } }) => {
            const group = config?.params?.group ?? 'soon';
            const items = group === 'expired' ? [item({ eformId: 'ef-2', requesterName: 'Budi Santoso', group: 'expired', daysLeft: -3, endDate: '2026-11-20' })] : [item()];
            return { data: { group, counts: COUNTS, items } };
        });
        vi.mocked(api.post).mockResolvedValue({ data: { ticketId: 't-new', ticketNumber: '231126-IT-0001' } });
    });

    it('opens on "Segera berakhir" and shows the counts of every group', async () => {
        renderTab();
        expect(await screen.findByText('Andi Pratama')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/request-flow/center/access', { params: { group: 'soon' } });
        expect(screen.getByRole('button', { name: /Segera berakhir/ })).toHaveTextContent('1');
        expect(screen.getByRole('button', { name: /Permanen/ })).toHaveTextContent('3');
    });

    it('clicking a KPI card switches the group', async () => {
        renderTab();
        await screen.findByText('Andi Pratama');
        fireEvent.click(screen.getByRole('button', { name: /Kedaluwarsa/ }));
        expect(await screen.findByText('Budi Santoso')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/request-flow/center/access', { params: { group: 'expired' } });
    });

    it('"Ingatkan" shows the notice the requester gets, then sends it', async () => {
        renderTab();
        fireEvent.click(await screen.findByRole('button', { name: 'Ingatkan' }));
        expect(api.post).not.toHaveBeenCalled();
        const dialog = screen.getByRole('dialog', { name: 'Ingatkan Andi Pratama?' });
        expect(within(dialog).getByLabelText('Isi pengingat')).toHaveTextContent(/berakhir/);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Kirim pengingat' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/request-flow/center/access/ef-1/remind'));
        expect(toast.success).toHaveBeenCalledWith('Pengingat dikirim ke Andi Pratama');
    });

    it('"Cabut akses" asks first, then files the revoke ticket and names it', async () => {
        renderTab();
        await screen.findByText('Andi Pratama');
        fireEvent.click(screen.getByRole('button', { name: /Kedaluwarsa/ }));
        fireEvent.click(await screen.findByRole('button', { name: 'Cabut akses' }));
        expect(api.post).not.toHaveBeenCalled();
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent('Budi Santoso');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Buat tiket' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/request-flow/center/access/ef-2/revoke'));
        expect(await screen.findByRole('link', { name: 'Tiket pencabutan dibuat' })).toBeInTheDocument();
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Tiket 231126-IT-0001 dibuat untuk mencabut akses', expect.objectContaining({ action: expect.objectContaining({ label: 'Buka tiket' }) })));
    });

    it('after "Ingatkan" the row says the requester was reminded', async () => {
        renderTab();
        fireEvent.click(await screen.findByRole('button', { name: 'Ingatkan' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kirim pengingat' }));
        expect(await screen.findByText('Sudah diingatkan')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ingatkan' })).toBeNull();
    });

    it('search narrows the list by name or department and can be cleared', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { group: 'soon', counts: COUNTS, items: [item(), item({ eformId: 'ef-3', requesterName: 'Citra Dewi', department: 'Finance' })] } });
        renderTab();
        await screen.findByText('Citra Dewi');
        fireEvent.change(screen.getByLabelText('Cari pemohon'), { target: { value: 'finance' } });
        expect(screen.queryByText('Andi Pratama')).toBeNull();
        expect(screen.getByText('Menampilkan 1 dari 2 akses')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Cari pemohon'), { target: { value: 'zzz' } });
        expect(screen.getByText('Tidak ada akses yang cocok dengan pencarian ini.')).toBeInTheDocument();
        fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Hapus pencarian' }));
        expect(screen.getByText('Andi Pratama')).toBeInTheDocument();
    });

    it('opens on the group named in the link', async () => {
        renderTab('/devices-access/akses?kelompok=expired');
        expect(await screen.findByText('Budi Santoso')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/request-flow/center/access', { params: { group: 'expired' } });
    });

    it('each row links to its ticket', async () => {
        renderTab();
        expect(await screen.findByRole('link', { name: 'Buka tiket Andi Pratama' })).toHaveAttribute('href', '/tickets/t-1');
    });

    it('an empty group says what it means and offers the next group that has accesses', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { group: 'soon', counts: { soon: 0, expired: 2, active: 1, permanent: 0 }, items: [] } });
        renderTab();
        expect(await screen.findByText('Tidak ada akses yang berakhir dalam 7 hari ke depan.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Lihat 2 akses kedaluwarsa' }));
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/request-flow/center/access', { params: { group: 'expired' } }));
    });

    it('mockup: each row has a timeline bar from start to end with a marker for today', async () => {
        renderTab();
        await screen.findAllByRole('listitem');
        expect(document.querySelectorAll('.da-tl-fill').length).toBeGreaterThan(0);
        expect(document.querySelectorAll('.da-tl-today').length).toBeGreaterThan(0);
    });
});

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { ScheduleTab } from '../tabs/ScheduleTab';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));

vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u-2' } }) }));

vi.mock('@/features/hardware-request/components/scheduling/ScheduleProposeModal', () => ({
    ScheduleProposeModal: ({ requestId, arrivedItems, defaultTechnicianId }: { requestId: string; arrivedItems: Array<{ id: string }>; defaultTechnicianId?: string }) => (
        <div role="dialog" aria-label="Usulkan jadwal">{requestId}|{arrivedItems.map((i) => i.id).join(',')}|{defaultTechnicianId}</div>
    ),
}));

afterEach(cleanup);

const ev = (id: string, tech: string, techId: string, start: string, over: Record<string, unknown> = {}) => ({
    scheduleId: id, ticketId: `t-${id}`, ticketNumber: `N-${id}`, title: `Pasang ${id}`, siteId: 's', technicianId: techId, technicianName: tech,
    status: 'CONFIRMED', start, end: start, ...over,
});
const WEEK = {
    weekStart: '2026-11-23',
    events: [
        ev('a', 'YUDI ARTA', 'u-1', '2026-11-24T02:00:00Z'),
        ev('b', 'BENY SAPUTRA', 'u-2', '2026-11-25T03:00:00Z'),
        ev('c', 'YUDI ARTA', 'u-1', '2026-11-26T02:00:00Z', { status: 'PROPOSED_AWAITING_USER' }),
    ],
    load: [{ technicianId: 'u-1', technicianName: 'YUDI ARTA', count: 2 }, { technicianId: 'u-2', technicianName: 'BENY SAPUTRA', count: 1 }],
};

function renderTab() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><MemoryRouter><ScheduleTab today="2026-11-25" /></MemoryRouter></QueryClientProvider>);
}

describe('ScheduleTab', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
        vi.mocked(api.get).mockResolvedValue({ data: WEEK });
    });

    it('asks for the week of today (Monday start) and lays the events on their days', async () => {
        renderTab();
        expect(await screen.findByText('Pasang a')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/request-flow/center/schedule', { params: { weekStart: '2026-11-23' } });
        expect(screen.getAllByTestId('week-day')).toHaveLength(7);
    });

    it('filtering by technician hides the events of the other technicians', async () => {
        renderTab();
        await screen.findByText('Pasang a');
        fireEvent.click(screen.getByRole('button', { name: 'BENY' }));
        expect(screen.queryByText('Pasang a')).toBeNull();
        expect(within(screen.getByRole('region', { name: 'Kalender pemasangan' })).getByText('Pasang b')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Semua teknisi' }));
        expect(screen.getByText('Pasang a')).toBeInTheDocument();
    });

    it('marks an install still waiting for the requester to choose', async () => {
        renderTab();
        const waiting = await screen.findByText('Pasang c');
        expect(waiting.closest('[data-state]')).toHaveAttribute('data-state', 'wait');
    });

    it('shows the technician load and flags a busy one', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { ...WEEK, load: [{ technicianId: 'u-1', technicianName: 'YUDI ARTA', count: 3 }] } });
        renderTab();
        const load = screen.getByRole('region', { name: 'Beban teknisi minggu ini' });
        expect(await within(load).findByText('YUDI')).toBeInTheDocument();
        expect(load.querySelector('.hot')).not.toBeNull();
    });

    it('keeps my installation today when browsing another week', async () => {
        vi.mocked(api.get).mockImplementation(async (_url, config) => ({ data: config?.params.weekStart === WEEK.weekStart ? WEEK : { events: [], load: [] } }));
        renderTab();
        const today = await screen.findByRole('region', { name: 'Jadwal saya hari ini' });
        expect(await within(today).findByRole('link', { name: /Pasang b/ })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Minggu berikutnya' }));
        await waitFor(() => expect(within(screen.getByRole('region', { name: 'Kalender pemasangan' })).queryByText('Pasang b')).not.toBeInTheDocument());
        expect(within(today).getByRole('link', { name: /Pasang b/ })).toBeInTheDocument();
    });

    it('moves to the next week', async () => {
        renderTab();
        await screen.findByText('Pasang a');
        fireEvent.click(screen.getByRole('button', { name: 'Minggu berikutnya' }));
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/request-flow/center/schedule', { params: { weekStart: '2026-11-30' } }));
    });

    it('each event opens its ticket', async () => {
        renderTab();
        expect(await screen.findByRole('link', { name: /Pasang a/ })).toHaveAttribute('href', '/tickets/t-a');
    });

    it('mockup: four KPI cards and the side panel with the queue that still needs a schedule', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { ...WEEK, unscheduled: [{ ticketId: 't-q', ticketNumber: '150926-GEN-0011', title: 'Hardware Request HR-2026-0018', requesterName: 'User SPJ' }], rescheduleRequested: 2 } });
        renderTab();
        await screen.findByText('Pasang a');
        for (const label of ['Minggu ini', 'Belum dijadwalkan', 'Menunggu pemohon pilih', 'Minta jadwal ulang']) expect(screen.getByRole('button', { name: new RegExp(label) })).toBeInTheDocument();
        const queue = screen.getByRole('region', { name: 'Perlu dijadwalkan' });
        expect(within(queue).getByRole('link', { name: /Hardware Request HR-2026-0018/ })).toHaveAttribute('href', '/tickets/t-q');
        expect(screen.getByRole('region', { name: 'Jadwal saya hari ini' })).toBeInTheDocument();
    });
    it('a KPI filters the calendar to installs still waiting for the requester, and the bar clears it', async () => {
        renderTab();
        await screen.findByText('Pasang a');
        fireEvent.click(screen.getByRole('button', { name: /Menunggu pemohon pilih/ }));
        const calendar = screen.getByRole('region', { name: 'Kalender pemasangan' });
        expect(within(calendar).queryByText('Pasang a')).toBeNull();
        expect(within(calendar).getByText('Pasang c')).toBeInTheDocument();
        fireEvent.click(within(calendar).getByRole('button', { name: 'Hapus filter' }));
        expect(within(calendar).getByText('Pasang a')).toBeInTheDocument();
    });

    it('counts a reschedule request apart from an install waiting for the requester', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { ...WEEK, events: [...WEEK.events, ev('d', 'YUDI ARTA', 'u-1', '2026-11-27T02:00:00Z', { status: 'RESCHEDULE_REQUESTED' })] } });
        renderTab();
        const moved = await screen.findByText('Pasang d');
        expect(moved.closest('[data-state]')).toHaveAttribute('data-state', 'moved');
        expect(within(screen.getByRole('button', { name: /Menunggu pemohon pilih/ })).getByText('1')).toBeInTheDocument();
    });

    it('marks today and offers a way back to it from another week', async () => {
        renderTab();
        await screen.findByText('Pasang a');
        expect(screen.getAllByTestId('week-day')[2]).toHaveClass('is-today');
        expect(screen.queryByRole('button', { name: 'Hari ini' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Minggu berikutnya' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Hari ini' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Hari ini' })).toBeNull());
    });

    it('an empty week says so and points at the queue', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { weekStart: '2026-11-23', events: [], load: [], unscheduled: [{ ticketId: 't-q', ticketNumber: 'Q-1', title: 'PC AIO', requesterName: 'EKLESIA' }], rescheduleRequested: 0 } });
        renderTab();
        expect(await screen.findByText('Belum ada pemasangan di minggu ini')).toBeInTheDocument();
        expect(screen.getByText(/1 permintaan barangnya sudah siap/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Jadwalkan dari antrean' })).toBeInTheDocument();
    });

    it('schedules a queued request from here with its arrived items, proposing the technician with the lightest week', async () => {
        vi.mocked(api.get).mockImplementation(async (url: string) => {
            if (url === '/request-flow/t-q') return { data: { hardware: { requestId: 'hr-9', items: [{ id: 'i-1', deliveryStatus: 'ARRIVED' }, { id: 'i-2', deliveryStatus: 'ORDERED' }] } } };
            if (url === '/users/technicians') return { data: [{ id: 'u-1', fullName: 'YUDI ARTA' }, { id: 'u-2', fullName: 'BENY SAPUTRA' }] };
            return { data: { ...WEEK, unscheduled: [{ ticketId: 't-q', ticketNumber: 'Q-1', title: 'PC AIO', requesterName: 'EKLESIA' }] } };
        });
        renderTab();
        fireEvent.click(await screen.findByRole('button', { name: 'Jadwalkan PC AIO' }));
        expect(await screen.findByRole('dialog', { name: 'Usulkan jadwal' })).toHaveTextContent('hr-9|i-1|u-2');
    });

    it('lists every reschedule request of every week and proposes a new time from the list', async () => {
        const move = { scheduleId: 's-m', ticketId: 't-m', ticketNumber: 'M-1', title: 'Laptop Dina', requesterName: 'DINA', technicianId: 'u-1', technicianName: 'YUDI ARTA', start: '2026-12-02T02:00:00Z', end: '2026-12-02T03:00:00Z', reason: 'Saya cuti hari itu' };
        vi.mocked(api.get).mockImplementation(async (url: string) => {
            if (url === '/request-flow/t-m') return { data: { hardware: { requestId: 'hr-m', items: [{ id: 'i-m', deliveryStatus: 'ARRIVED' }] } } };
            if (url === '/users/technicians') return { data: [{ id: 'u-1', fullName: 'YUDI ARTA' }, { id: 'u-2', fullName: 'BENY SAPUTRA' }] };
            return { data: { ...WEEK, rescheduleRequested: 1, rescheduleItems: [move] } };
        });
        renderTab();
        fireEvent.click(await screen.findByRole('button', { name: /Minta jadwal ulang/ }));
        const list = await screen.findByRole('dialog', { name: 'Permintaan jadwal ulang' });
        expect(list).toHaveTextContent('Saya cuti hari itu');
        expect(list).toHaveTextContent('Rabu, 2 Desember');
        fireEvent.click(within(list).getByRole('button', { name: 'Usulkan waktu baru untuk Laptop Dina' }));
        expect(await screen.findByRole('dialog', { name: 'Usulkan jadwal' })).toHaveTextContent('hr-m|i-m|u-2');
    });

    it('says so when nobody asked to move an install', async () => {
        renderTab();
        fireEvent.click(await screen.findByRole('button', { name: /Minta jadwal ulang/ }));
        expect(await screen.findByText('Tidak ada pemohon yang minta jadwal ulang.')).toBeInTheDocument();
    });
});

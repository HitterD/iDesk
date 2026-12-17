import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { phaseRows, SummaryTab } from '../tabs/SummaryTab';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

afterEach(cleanup);

const SUMMARY = {
    activeHardware: 5, inProcurement: 2, waitingInstall: 1, doneThisMonth: 4,
    byPhase: [{ phase: 'INSTALLATION', count: 1 }, { phase: 'SUBMITTED', count: 2 }, { phase: 'COMPLETED', count: 9 }, { phase: 'PROCUREMENT', count: 2 }],
    topItems: [{ name: 'Laptop Standar', count: 3 }], age: { fresh: 2, week: 1, old: 2 },
};

function renderTab() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><MemoryRouter><SummaryTab /></MemoryRouter></QueryClientProvider>);
}

describe('SummaryTab', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
        vi.mocked(api.get).mockImplementation(async (url: string) => {
            if (url.endsWith('/summary')) return { data: SUMMARY };
            if (url.endsWith('/access')) return { data: { group: 'soon', counts: { soon: 3, expired: 1, active: 0, permanent: 0 }, items: [] } };
            return { data: { weekStart: '2026-11-23', events: [], load: [], unscheduled: [{ ticketId: 't-1', ticketNumber: 'HR-1', title: 'Laptop', requesterName: 'Andi' }] } };
        });
    });

    it('phases follow the order a request goes through, without finished or empty ones', () => {
        expect(phaseRows(SUMMARY.byPhase).map((r) => r.key)).toEqual(['SUBMITTED', 'PROCUREMENT', 'INSTALLATION']);
    });

    it('"Perlu perhatian" lists what waits for IT, each linked to the tab that handles it', async () => {
        renderTab();
        const card = await screen.findByRole('region', { name: 'Perlu perhatian' });
        expect(await within(card).findByRole('link', { name: /akses kedaluwarsa/ })).toHaveAttribute('href', '/devices-access/akses?kelompok=expired');
        expect(within(card).getByRole('link', { name: /belum dijadwalkan/ })).toHaveAttribute('href', '/devices-access/jadwal');
        expect(within(card).getByText('request berjalan lebih dari 7 hari')).toBeInTheDocument();
    });

    it('no longer repeats the technician load of the schedule tab', async () => {
        renderTab();
        await screen.findByText('Laptop Standar');
        expect(screen.queryByText('Beban teknisi')).toBeNull();
    });
});

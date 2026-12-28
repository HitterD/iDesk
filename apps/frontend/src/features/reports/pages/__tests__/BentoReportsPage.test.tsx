import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi, describe, it, expect, beforeEach, beforeAll } from 'vitest';
import type { OverviewKpis, ReportOverview } from '../../overview/types';

const auth = { user: { id: 'me', role: 'ADMIN', siteId: 's1' } as { id: string; role: string; siteId: string } };
vi.mock('@/stores/useAuth', () => ({ useAuth: () => auth }));
const get = vi.fn();
const preview = vi.fn();
vi.mock('../../components/PDFPreviewModal', () => ({ usePDFPreview: () => ({ openPreview: preview }), PDFPreviewModal: () => null }));
vi.mock('@/lib/api', () => ({ default: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('recharts', async (orig) => {
    const mod = await orig<typeof import('recharts')>();
    return { ...mod, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 600, height: 200 }}>{children}</div> };
});

const kpis = (over: Partial<OverviewKpis> = {}): OverviewKpis => ({
    created: 139, cancelled: 2, eligible: 137, resolved: 122, pending: 15, waitingVendor: 2, resolutionRate: 89.05,
    slaEvaluated: 123, slaMet: 114, slaBreached: 9, slaRate: 92.68,
    firstResponseEvaluated: 135, firstResponseMet: 129, firstResponseRate: 95.56,
    avgResponseMinutes: 81, avgResolutionMinutes: 979, avgPerDay: 7.7, ...over,
});

const ticket = { id: 't1', ticketNumber: 'TKT-0101', title: 'Printer gudang macet', priority: 'URGENT', status: 'IN_PROGRESS', category: 'Hardware', requester: 'Rina', department: 'Gudang', assignee: 'Andi Pratama', createdAt: '2026-12-02T02:00:00.000Z', resolvedAt: null, overdueMinutes: 300, ageMinutes: 1200 };
const agent = {
    agentId: 'a1', name: 'Andi Pratama', assigned: 30, resolved: 27, pending: 3, resolutionRate: 90,
    avgResponseMinutes: 40, firstResponseEvaluated: 29, firstResponseMet: 28, firstResponseRate: 96.55, avgResolutionMinutes: 600,
    slaEvaluated: 27, slaMet: 25, slaBreached: 2, slaRate: 92.59, ratingAvg: 4.7, ratingCount: 12,
    byPriority: [{ priority: 'URGENT', label: 'Urgent', assigned: 6, resolved: 5, slaEvaluated: 5, slaMet: 4, slaRate: 80 }],
    breachedTickets: [ticket],
};
const { agentId: _id, name: _n, byPriority: _p, breachedTickets: _b, ...agentTotals } = agent;

const overview: ReportOverview = {
    generatedAt: '2026-12-18T08:00:00.000Z',
    period: { startDate: '2026-12-01', endDate: '2026-12-31', label: 'Desember 2026', shortLabel: 'Des' },
    previousPeriod: { startDate: '2026-11-01', endDate: '2026-11-18', label: '1-18 November 2026', shortLabel: '1-18 Nov' },
    scopeLabel: 'Sepanjang, Semua Tim', periodInProgress: true,
    kpis: kpis(), previous: kpis({ created: 130, resolved: 110 }),
    daily: [{ date: '2026-12-01', created: 8, resolved: 7, pending: 1 }, { date: '2026-12-02', created: 6, resolved: 5, pending: 1 }],
    byStatus: [{ key: 'RESOLVED', label: 'Selesai', total: 122, resolved: 122, pending: 0, slaBreached: 7 }],
    byPriority: [], slaByPriority: [{ priority: 'URGENT', label: 'Urgent', total: 20, evaluated: 18, met: 16, breached: 2, rate: 88.89, firstResponseRate: 95, avgResolutionMinutes: 300 }],
    byCategory: [{ key: 'Hardware', label: 'Hardware', total: 40, resolved: 35, pending: 5, slaBreached: 3 }],
    byDepartment: [{ key: 'Gudang', label: 'Gudang', total: 25, resolved: 20, pending: 5, slaBreached: 2 }],
    byTeam: [], bySite: [],
    attention: { breached: [ticket], breachedTotal: 9, oldest: [ticket] },
    agents: [agent], agentTotals,
    highlights: ['139 tiket masuk, naik 7% dari 1-18 Nov.'],
};

const { BentoReportsPage } = await import('../BentoReportsPage');
const renderAt = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <BentoReportsPage />
        </QueryClientProvider>
    </MemoryRouter>,
);
const reportCalls = () => get.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/reports/'));

beforeAll(() => {
    // Radix menus use pointer capture and scrollIntoView, which jsdom lacks.
    Object.assign(Element.prototype, {
        hasPointerCapture: () => false, setPointerCapture: () => undefined, releasePointerCapture: () => undefined, scrollIntoView: () => undefined,
    });
});

describe('BentoReportsPage', () => {
    beforeEach(() => {
        auth.user = { id: 'me', role: 'ADMIN', siteId: 's1' };
        get.mockReset();
        preview.mockReset();
        get.mockImplementation((url: string) => {
            if (url.startsWith('/reports/overview')) return Promise.resolve({ data: overview });
            if (url.startsWith('/reports/export/')) return Promise.resolve({ data: new Blob(['x']) });
            if (url === '/reports/scheduled') return Promise.resolve({ data: { success: true, data: [] } });
            return Promise.resolve({ data: [] });
        });
    });

    it('loads one overview for the month and shows the KPIs with the comparison', async () => {
        renderAt('/reports');
        expect(await screen.findByText('Tiket masuk')).toBeInTheDocument();
        expect((await screen.findAllByText('139')).length).toBeGreaterThan(0);
        expect(screen.getAllByText('92,7%').length).toBeGreaterThan(0);
        await waitFor(() => expect(reportCalls()).toEqual([expect.stringMatching(/^\/reports\/overview\?startDate=\d{4}-\d{2}-01&endDate=\d{4}-\d{2}-\d{2}&siteId=s1/)]));
        expect(screen.getByText('Perlu perhatian')).toBeInTheDocument();
        expect(screen.getAllByRole('link', { name: /TKT-0101/ })[0]).toHaveAttribute('href', '/tickets/t1');
        expect(screen.getByRole('button', { name: 'Pilih tim' })).toBeInTheDocument();
    });

    it('exports the tab PDF and the monthly Excel with the same scope', async () => {
        const user = userEvent.setup();
        globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
        globalThis.URL.revokeObjectURL = vi.fn();
        renderAt('/reports');
        await screen.findByText('Tiket masuk');

        await user.click(screen.getByRole('button', { name: 'Ekspor laporan' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau PDF' }));
        expect(preview).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/export\/pdf\/summary\?.*siteId=s1/), expect.stringMatching(/^ringkasan-layanan-ti_.*\.pdf$/), expect.any(String));

        await user.click(screen.getByRole('button', { name: 'Ekspor laporan' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Unduh Excel' }));
        // A whole month on Ringkasan keeps the monthly workbook the page always had.
        await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/export\/excel\?month=\d+&year=\d{4}&siteId=s1$/), { responseType: 'blob' }));
    });

    it('exports the technician PDF and the technician Excel from Kinerja Teknisi', async () => {
        const user = userEvent.setup();
        renderAt('/reports?tab=agent');
        const row = await screen.findByRole('button', { name: /Andi Pratama/ });
        expect(screen.getByText('Total tim')).toBeInTheDocument();
        await user.click(row);
        expect(row).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getAllByText('Printer gudang macet').length).toBeGreaterThan(0);

        await user.click(screen.getByRole('button', { name: 'Ekspor laporan' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau PDF' }));
        expect(preview).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/export\/pdf\/agents\?/), expect.stringMatching(/^kinerja-teknisi_/), expect.any(String));
        await user.click(screen.getByRole('button', { name: 'Ekspor laporan' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Unduh Excel' }));
        await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/export\/excel\/agents\?startDate=.*&endDate=.*siteId=s1/), { responseType: 'blob' }));
    });

    it('picks a quarter and downloads its summary workbook', async () => {
        const user = userEvent.setup();
        renderAt('/reports');
        await screen.findByText('Tiket masuk');
        await user.click(screen.getByRole('button', { name: /^Periode:/ }));
        await user.click(await screen.findByRole('button', { name: 'Kuartal ini' }));
        expect(screen.getByRole('button', { name: /^Periode: Kuartal [1-4] \d{4}/ })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Ekspor laporan' }));
        expect(await screen.findByText('Excel kuartalan')).toBeInTheDocument();
        await user.click(screen.getByRole('menuitem', { name: 'Unduh Excel' }));
        await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/export\/excel\/custom\?startDate=\d{4}-(01|04|07|10)-01&/), { responseType: 'blob' }));
    });

    it('does not fetch reports for restricted users without a site', async () => {
        auth.user = { id: 'me', role: 'AGENT', siteId: '' };
        renderAt('/reports');
        await waitFor(() => expect(screen.getByText('Site akun belum tersedia')).toBeInTheDocument());
        expect(reportCalls()).toEqual([]);
    });

    it('maps the old ?tab= values and shows the locked team for agents', async () => {
        auth.user = { id: 'me', role: 'AGENT_ORACLE', siteId: 's1' };
        renderAt('/reports?tab=volume');
        expect(await screen.findByText('Tiket masuk')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Ringkasan/, pressed: true })).toBeInTheDocument();
        expect(screen.getByLabelText('Tim ICT: Oracle / K2')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Pilih tim' })).not.toBeInTheDocument();
        await waitFor(() => expect(reportCalls()[0]).toMatch(/team=ORACLE_DEV/));
    });

    it('lets the manager widen to every site, without Jadwal Kirim', async () => {
        const user = userEvent.setup();
        auth.user = { id: 'mgr', role: 'MANAGER', siteId: 's1' };
        renderAt('/manager/reports?tab=scheduled');
        expect(await screen.findByText('Tiket masuk')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pilih tim' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Jadwal Kirim/ })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Semua site' }));
        await waitFor(() => expect(reportCalls().at(-1)).not.toMatch(/siteId=/));
    });

    it('shows Jadwal Kirim to admins without loading the overview', async () => {
        renderAt('/reports?tab=scheduled');
        expect(await screen.findByText('Belum ada jadwal kirim')).toBeInTheDocument();
        expect(reportCalls().some((url) => url.startsWith('/reports/overview'))).toBe(false);
        expect(within(screen.getByRole('group', { name: 'Jenis laporan' })).getByRole('button', { name: /Jadwal Kirim/, pressed: true })).toBeInTheDocument();
    });
});

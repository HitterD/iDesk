import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScheduledReportsTab } from '../ScheduledReportsTab';
import api from '@/lib/api';

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        patch: vi.fn(),
        delete: vi.fn(),
    },
}));

beforeEach(() => {
    vi.clearAllMocks();
    if (!window.matchMedia) {
        Object.defineProperty(window, 'matchMedia', {
            writable: true,
            value: vi.fn().mockImplementation((query: string) => ({
                matches: false,
                media: query,
                onchange: null,
                addListener: vi.fn(),
                removeListener: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                dispatchEvent: vi.fn(),
            })),
        });
    }
    if (!('ResizeObserver' in globalThis)) {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
        };
    }
});

const createWrapper = () => {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: 0 },
            mutations: { retry: false },
        },
    });
    return ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
};

const mockConfigs = [
    {
        id: 'cfg-1',
        name: 'Daily Summary Operations',
        reportType: 'MONTHLY_SUMMARY',
        schedule: 'DAILY',
        sendTime: '08:00',
        siteId: 'site-1',
        site: { id: 'site-1', code: 'SPI', name: 'Sepanjang' },
        recipientUserIds: ['user-1', 'user-2'],
        targetAgentCategory: null,
        targetTeam: null,
        isActive: true,
        lastRunAt: '2026-08-20T08:00:00.000Z',
        nextRunAt: '2026-08-21T01:00:00.000Z',
        lastExecution: { status: 'FAILED', executedAt: '2026-08-20T01:00:00.000Z', recipientsCount: 2, emailsSent: 0, errorMessage: 'SMTP menolak koneksi' },
        createdAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-01T00:00:00.000Z',
    },
];

const mockSites = [
    { id: 'site-1', code: 'SPI', name: 'Sepanjang' },
    { id: 'site-2', code: 'WRI', name: 'Waru' },
];

const mockRecipients = [
    { id: 'user-1', fullName: 'Bagas IT Support', email: 'bagas@idesk.com', role: 'AGENT' },
    { id: 'user-2', fullName: 'Fendy Oracle Support', email: 'fendy@idesk.com', role: 'AGENT_ORACLE' },
];

describe('ScheduledReportsTab', () => {
    it.each([true, false])('exposes responsive actions with canManage=%s', async (canManage) => {
        vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/reports/scheduled' ? { success: true, data: mockConfigs } : [] }));
        render(<ScheduledReportsTab canManage={canManage} currentSiteId="site-1" />, { wrapper: createWrapper() });
        const history = await screen.findByRole('button', { name: /Riwayat kirim Daily/ });
        expect(history.closest('.res-hide-m')).toBeNull();
        for (const action of ['Kirim sekarang', 'Ubah', 'Hapus']) {
            const button = screen.queryByRole('button', { name: `${action} Daily Summary Operations` });
            if (canManage) {
                expect(button).toBeInTheDocument();
                expect(button?.closest('.res-hide-m')).toBeNull();
            } else expect(button).not.toBeInTheDocument();
        }
    });

    it('renders scheduled reports list with stats and active configs', async () => {
        (api.get as any).mockImplementation((url: string) => {
            if (url === '/reports/scheduled') {
                return Promise.resolve({ data: { success: true, data: mockConfigs } });
            }
            if (url === '/sites/active') {
                return Promise.resolve({ data: mockSites });
            }
            return Promise.resolve({ data: [] });
        });

        render(<ScheduledReportsTab canManage={true} currentSiteId="site-1" />, {
            wrapper: createWrapper(),
        });

        expect(await screen.findByText('Daily Summary Operations')).toBeInTheDocument();
        expect(screen.getByText('Jadwal aktif')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Jadwal baru/ })).toBeInTheDocument();
        expect(screen.getByText('2 penerima')).toBeInTheDocument();
        // the last send failed: the badge says so and carries the reason
        const failed = screen.getByText('Gagal');
        expect(failed.closest('[title]')).toHaveAttribute('title', 'SMTP menolak koneksi');
        expect(screen.getAllByText('Kirim berikutnya').length).toBeGreaterThanOrEqual(2); // stat card and column
    });

    const waiting = { userId: 'user-1', reason: 'queued: masih dalam proses, belum terkirim' };
    const rejected = { userId: 'user-2', reason: 'send_failed: 550' };

    it.each([
        ['only mail still on its way', [waiting], 'Keterangan'],
        ['a real failure as well', [waiting, rejected], 'Penyebab gagal'],
    ])('reads "Dalam proses" in the list and the history: %s', async (_, skipped, noteTitle) => {
        const user = userEvent.setup();
        const run = { status: 'PARTIAL', executedAt: '2026-08-20T01:00:00.000Z', recipientsCount: 2, emailsSent: 0, errorMessage: JSON.stringify({ skipped }) };
        vi.mocked(api.get).mockImplementation(async (url) => ({
            data: url === '/reports/scheduled'
                ? { success: true, data: [{ ...mockConfigs[0], lastExecution: { ...run, pendingCount: 1 } }] }
                : url.endsWith('/executions')
                    ? { success: true, data: [{ ...run, id: 'ex-1', configId: 'cfg-1', metadata: { pendingCount: 1 } }] }
                    : [],
        }));
        render(<ScheduledReportsTab canManage currentSiteId="site-1" />, { wrapper: createWrapper() });

        expect(await screen.findByText('Dalam proses')).toBeInTheDocument();
        expect(screen.getByText('1 jadwal masih dalam proses')).toBeInTheDocument();
        expect(screen.queryByText('semua kiriman terakhir berhasil')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Riwayat kirim Daily/ }));
        const note = (await screen.findByText(`${noteTitle}:`)).parentElement!;
        expect(note.className).toContain(noteTitle === 'Keterangan' ? 'bg-amber-50' : 'bg-red-50');
        expect(screen.getAllByText('Dalam proses')).toHaveLength(2);
        expect(screen.queryByText('Sebagian terkirim')).not.toBeInTheDocument();
    });

    it('shows a paused schedule as Dijeda with no next send', async () => {
        vi.mocked(api.get).mockImplementation(async (url) => ({
            data: url === '/reports/scheduled'
                ? { success: true, data: [{ ...mockConfigs[0], isActive: false, nextRunAt: null, lastExecution: null }] }
                : [],
        }));
        render(<ScheduledReportsTab canManage currentSiteId="site-1" />, { wrapper: createWrapper() });
        expect(await screen.findByText('Dijeda', { selector: '.res-muted' })).toBeInTheDocument();
    });

    it('asks before sending a report now and only sends on confirm', async () => {
        const user = userEvent.setup();
        vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/reports/scheduled' ? { success: true, data: mockConfigs } : [] }));
        vi.mocked(api.post).mockResolvedValue({ data: { success: true } });
        render(<ScheduledReportsTab canManage currentSiteId="site-1" />, { wrapper: createWrapper() });

        await user.click(await screen.findByRole('button', { name: 'Kirim sekarang Daily Summary Operations' }));
        expect(await screen.findByText('Kirim laporan sekarang?')).toBeInTheDocument();
        expect(screen.getByText(/ke 2 penerima/)).toBeInTheDocument();
        expect(api.post).not.toHaveBeenCalled();

        await user.click(within(screen.getByRole('alertdialog')).getAllByRole('button', { name: 'Batal' }).at(-1)!);
        expect(api.post).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Kirim sekarang Daily Summary Operations' }));
        const dialog = await screen.findByRole('alertdialog');
        await user.click(within(dialog).getByRole('button', { name: 'Kirim sekarang' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/reports/scheduled/cfg-1/trigger'));
    });

    it('opens create modal with modern recipient picker and search filter', async () => {
        const user = userEvent.setup();
        (api.get as any).mockImplementation((url: string) => {
            if (url === '/reports/scheduled') {
                return Promise.resolve({ data: { success: true, data: mockConfigs } });
            }
            if (url === '/sites/active') {
                return Promise.resolve({ data: mockSites });
            }
            if (url.startsWith('/reports/scheduled/recipients')) {
                return Promise.resolve({ data: { success: true, data: mockRecipients } });
            }
            return Promise.resolve({ data: [] });
        });

        render(<ScheduledReportsTab canManage={true} currentSiteId="site-1" />, {
            wrapper: createWrapper(),
        });

        await user.click(await screen.findByRole('button', { name: /Jadwal baru/ }));

        expect(await screen.findByText('Jadwal kirim baru')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('Cari nama atau email…')).toBeInTheDocument();
        expect(await screen.findByText('Bagas IT Support')).toBeInTheDocument();
        expect(await screen.findByText('Fendy Oracle Support')).toBeInTheDocument();
    });
});

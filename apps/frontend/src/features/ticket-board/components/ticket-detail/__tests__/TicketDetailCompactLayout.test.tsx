import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { BentoTicketDetailPage } from '../../../pages/BentoTicketDetailPage';
import { ClientTicketDetailPage } from '../../../../client/pages/ClientTicketDetailPage';

const mqState = vi.hoisted(() => ({ narrow: true, short: true }));

vi.mock('@/hooks/useMediaQuery', () => ({
    useMediaQuery: (query: string) => {
        if (query.includes('1439')) return mqState.narrow;
        if (query.includes('799')) return mqState.short;
        if (query.includes('1024')) return true;
        return false;
    },
}));

vi.mock('@/lib/api', () => ({
    default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('@/stores/useAuth', () => {
    const state = { user: { id: 'u-1', fullName: 'Ngo Sri Sundari', role: 'AGENT_OPERATIONAL_SUPPORT', siteId: 'spj' } };
    return { useAuth: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});

const socketMock = vi.hoisted(() => ({
    isConnected: true,
    socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
}));

vi.mock('@/lib/socket', () => ({
    useSocket: () => socketMock,
}));

vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/slaCountdown')>()),
    useSlaClock: () => null,
}));

const regularTicket = {
    id: 't-reg',
    ticketNumber: '051226-NGO-0012',
    title: 'Printer lantai 2 tidak bisa mencetak',
    description: 'Printer HP LaserJet error paper jam',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    category: 'HARDWARE',
    createdAt: '2026-12-05T01:00:00Z',
    updatedAt: '2026-12-05T02:00:00Z',
    viewerAccess: 'handler',
    user: { id: 'u-2', fullName: 'Ngo Sri Sundari' },
    assignedTo: { id: 'u-1', fullName: 'Alfith Jian Farina' },
    participants: [],
    messages: [],
};

const requestTicket = {
    ...regularTicket,
    id: 't-req',
    ticketNumber: '041226-FIN-0017',
    title: 'Akses VPN',
    ticketType: 'EFORM_REQUEST',
    isNonSla: true,
    requestKind: 'EFORM',
};

const flowView = {
    kind: 'EFORM',
    phase: 'upload',
    phaseLabel: 'Menunggu form ber-TTD',
    route: 'NONE',
    managerId: null,
    gmId: null,
    hardwareSource: null,
    returnedReason: null,
    rescheduleCount: 0,
    documentVersion: 1,
    revisions: [],
    viewerRoleInFlow: 'REQUESTER',
    eform: { formType: 'VPN', documentNumber: 'F/ICT/04/0026', startDate: '2027-01-01', endDate: '2027-12-31', approvalMode: 'PAPER_UPLOAD', canChangeSignedForm: true, fields: {}, hasCredentials: true, requiresGm: false },
};

function stubTicket(ticket: typeof regularTicket) {
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    vi.mocked(api.patch).mockResolvedValue({ data: {} });
    vi.mocked(api.get).mockImplementation(async (url: string) => {
        if (url === `/tickets/${ticket.id}`) return { data: ticket };
        if (url === `/request-flow/${ticket.id}`) return { data: flowView };
        if (url === '/ticket-attributes') return { data: { categories: [], priorities: [], devices: [], software: [] } };
        if (url === '/sla-config') return { data: [] };
        if (url.includes('/reminders')) return { data: { data: [] } };
        if (url.includes('/requester-device')) return { data: { requesterIp: null, requesterHostname: null, recentDevices: [] } };
        return { data: [] };
    });
}

describe('Ticket detail compact laptop behavior (ICT & Requester)', () => {
    beforeEach(() => {
        localStorage.clear();
        mqState.narrow = true;
        mqState.short = true;
        vi.clearAllMocks();
    });
    afterEach(cleanup);

    it('hides the pinned bar and header pin icon on request tickets, while folding it into header pin icon on ordinary tickets', async () => {
        stubTicket(requestTicket);
        const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { unmount } = render(
            <QueryClientProvider client={qc1}>
                <MemoryRouter initialEntries={[`/client/tickets/${requestTicket.id}`]}>
                    <Routes>
                        <Route path="/client/tickets/:id" element={<ClientTicketDetailPage />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByTestId('request-status-bar');
        expect(document.querySelector('[data-pinned-bar]')).toBeNull();
        expect(screen.queryByTestId('header-pin-toggle')).not.toBeInTheDocument();
        // On short viewports (< 800 px), the status bar sits inside `.chat-stream` so it scrolls with messages.
        const stream = document.querySelector('.chat-stream') as HTMLElement;
        expect(stream.contains(screen.getByTestId('request-status-bar'))).toBe(true);
        unmount();

        stubTicket(regularTicket);
        const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc2}>
                <MemoryRouter initialEntries={[`/tickets/${regularTicket.id}`]}>
                    <Routes>
                        <Route path="/tickets/:id" element={<BentoTicketDetailPage />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        const pinBtn = await screen.findByTestId('header-pin-toggle');
        expect(document.querySelector('[data-pinned-bar]')).toBeNull();
        expect(screen.queryByTestId('header-pin-popover')).not.toBeInTheDocument();

        fireEvent.click(pinBtn);
        expect(screen.getByTestId('header-pin-popover')).toHaveTextContent('Printer HP LaserJet error paper jam');
    });

    it('persists the right-side inspector drawer open/closed state per user in localStorage on < 1440 px', async () => {
        stubTicket(requestTicket);
        localStorage.setItem('idesk:inspector-drawer:u-1', 'open');

        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={[`/tickets/${requestTicket.id}`]}>
                    <Routes>
                        <Route path="/tickets/:id" element={<BentoTicketDetailPage />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        expect(await screen.findByTestId('inspector-strip')).toBeInTheDocument();
        expect(screen.getByTestId('inspector-drawer')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Tutup info tiket' }));
        expect(screen.queryByTestId('inspector-drawer')).not.toBeInTheDocument();
        expect(localStorage.getItem('idesk:inspector-drawer:u-1')).toBe('closed');

        fireEvent.click(screen.getByRole('button', { name: 'Progres' }));
        expect(screen.getByTestId('inspector-drawer')).toBeInTheDocument();
        expect(localStorage.getItem('idesk:inspector-drawer:u-1')).toBe('open');
    });

    it('keeps action CTA visible via floating status entry when a long chat opens scrolled to bottom on a short viewport (< 800 px)', async () => {
        const longMessages = Array.from({ length: 24 }, (_, idx) => ({
            id: `m-${idx + 1}`,
            content: `Pesan percakapan ke-${idx + 1} untuk menguji scroll otomatis di chat panjang`,
            createdAt: `2026-12-05T02:${String(idx).padStart(2, '0')}:00Z`,
            isSystemMessage: false,
            attachments: [],
            sender: { id: idx % 2 === 0 ? 'u-2' : 'u-1', fullName: idx % 2 === 0 ? 'Ngo Sri Sundari' : 'Alfith Jian Farina', role: idx % 2 === 0 ? 'USER' : 'AGENT_OPERATIONAL_SUPPORT' },
        }));
        stubTicket({ ...requestTicket, messages: longMessages });

        const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
        const origScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
        const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1400 });
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 460 });
        HTMLElement.prototype.scrollIntoView = function (arg) {
            const stream = this.closest('.chat-stream') as HTMLElement | null;
            if (stream && this !== stream) {
                const block = typeof arg === 'object' && arg !== null ? arg.block : undefined;
                stream.scrollTop = block === 'start' ? 0 : 940;
            }
        };

        try {
            const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            render(
                <QueryClientProvider client={qc}>
                    <MemoryRouter initialEntries={[`/client/tickets/${requestTicket.id}`]}>
                        <Routes>
                            <Route path="/client/tickets/:id" element={<ClientTicketDetailPage />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>,
            );

            // Wait for flow to load cleanly: `.sbar` is inside `.chat-stream` (at the top off-screen),
            // AND the zero-height floating entry `request-status-float` exposes the CTA immediately without scrolling up.
            const floatBar = await screen.findByTestId('request-status-float');
            expect(floatBar).toBeInTheDocument();
            const stream = document.querySelector('.chat-stream') as HTMLElement;
            expect(stream.contains(floatBar)).toBe(false);
            expect(floatBar.textContent).toContain('Upload form ber-TTD');

            // Clicking the CTA directly inside `request-status-float` opens UploadSignedFormDialog.
            const floatCta = floatBar.querySelector('button[data-primary="true"]') as HTMLButtonElement;
            expect(floatCta).toBeTruthy();
            fireEvent.click(floatCta);
            const uploadDialog = await screen.findByRole('dialog');
            expect(uploadDialog).toHaveTextContent('Upload form ber-TTD');
            expect(uploadDialog).toHaveTextContent('TTD digital, tanpa cetak');
            fireEvent.click(within(uploadDialog).getByRole('button', { name: 'Batal' }));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

            // Clicking "Detail" in the floating pill scrolls `.chat-stream` back to the top bar and hides the float pill.
            fireEvent.click(screen.getByRole('button', { name: 'Lihat status lengkap di atas' }));
            expect(stream.scrollTop).toBe(0);
            expect(screen.queryByTestId('request-status-float')).not.toBeInTheDocument();
            expect(screen.getByTestId('request-status-bar')).toBeInTheDocument();
        } finally {
            HTMLElement.prototype.scrollIntoView = origScrollIntoView;
            if (origScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', origScrollHeight);
            if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
        }
    });
});

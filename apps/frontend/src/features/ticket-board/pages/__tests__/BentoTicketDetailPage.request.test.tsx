import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { toast } from 'sonner';
import { FeatureErrorBoundary } from '@/components/ui/FeatureErrorBoundary';
import { BentoTicketDetailPage } from '../BentoTicketDetailPage';

type SocketListener = (...args: unknown[]) => void;

const mocks = vi.hoisted(() => {
    const socketHandlers = new Map<string, Set<SocketListener>>();
    const singletonSocket = {
        id: 'sock-1',
        connected: true,
        on: (ev: string, fn: SocketListener) => {
            if (!socketHandlers.has(ev)) socketHandlers.set(ev, new Set());
            socketHandlers.get(ev)!.add(fn);
        },
        off: (ev: string, fn: SocketListener) => {
            socketHandlers.get(ev)?.delete(fn);
        },
        emit: vi.fn(),
        trigger: (ev: string, ...args: unknown[]) => {
            socketHandlers.get(ev)?.forEach((fn) => fn(...args));
        },
    };
    return {
        socketHandlers,
        singletonSocket,
        user: { id: 'bagas-1', fullName: 'Bagastyo', role: 'AGENT_OPERATIONAL_SUPPORT', siteId: 'spj' },
    };
});

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        patch: vi.fn(),
        delete: vi.fn(),
    },
}));

vi.mock('@/stores/useAuth', () => ({
    useAuth: (selector?: (s: { user: typeof mocks.user }) => unknown) => {
        const state = { user: mocks.user };
        return selector ? selector(state) : state;
    },
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

vi.mock('@/lib/socket', () => ({
    useSocket: () => ({
        isConnected: true,
        socket: mocks.singletonSocket,
    }),
}));

vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/slaCountdown')>(),
    useSlaClock: () => null,
}));

const initialTicket = {
    id: '4db3ff1a-1ba2-4a64-bd77-3312f9a4dcc9',
    ticketNumber: '171126-GA-0009',
    title: 'Error sistem saat input data',
    description: 'Proses berhenti karena error. Nama sistem: Villa Reservation',
    status: 'TODO',
    priority: 'HIGH',
    category: 'SOFTWARE',
    handlingTeam: 'OPS_SUPPORT',
    siteId: 'spj',
    site: { id: 'spj', code: 'SPJ', name: 'Sepanjang' },
    createdAt: '2026-11-17T02:20:00.000Z',
    updatedAt: '2026-11-17T02:21:00.000Z',
    slaTarget: '2026-11-23T02:20:00.000Z',
    slaStartedAt: '2026-11-17T02:20:00.000Z',
    viewerAccess: 'handler',
    user: {
        id: 'amalia-1',
        fullName: 'Amalia Melany,,spsi.',
        email: 'akuamaliamelany@gmail.com',
        department: { name: 'GA MANAGEMENT' },
    },
    assignedTo: { id: 'yudi-1', fullName: 'Yudi Arta Trirensita' },
    participants: [],
    messages: [
        {
            id: 'msg-init',
            content: 'Proses berhenti karena error. Nama sistem: Villa Reservation',
            createdAt: '2026-11-17T02:20:00.000Z',
            isSystemMessage: false,
            attachments: [],
            sender: { id: 'amalia-1', fullName: 'Amalia Melany,,spsi.', role: 'USER' },
        },
    ],
};

function renderDetailPage(qc: QueryClient) {
    return render(
        <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={[`/tickets/${initialTicket.id}`]}>
                <FeatureErrorBoundary featureName="Ticket Detail">
                    <Routes>
                        <Route path="/tickets/:id" element={<BentoTicketDetailPage />} />
                    </Routes>
                </FeatureErrorBoundary>
            </MemoryRouter>
        </QueryClientProvider>,
    );
}


const REQUEST_TICKET = { ...initialTicket, ticketType: 'HARDWARE_REQUEST', title: 'Hardware Request HR-2026-0042' };
const FLOW = {
    kind: 'HARDWARE', phase: 'review', phaseLabel: 'Review IT', route: null, managerId: null, gmId: null, hardwareSource: null, returnedReason: null,
    rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
    hardware: { requestId: 'hr-1', requestNumber: 'HR-2026-0042', division: 'GA', recipients: [], items: [], schedule: null, assets: [] },
};

function stubApi(ticket: Record<string, unknown>) {
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    vi.mocked(api.patch).mockResolvedValue({ data: {} });
    vi.mocked(api.get).mockImplementation((url: string) => {
        if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: ticket });
        if (url === `/request-flow/${initialTicket.id}`) return Promise.resolve({ data: FLOW });
        if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
        if (url === '/sla-config') return Promise.resolve({ data: [] });
        if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
        return Promise.resolve({ data: [] });
    });
}

describe('BentoTicketDetailPage request ticket', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.socketHandlers.clear();
        window.HTMLElement.prototype.scrollIntoView = vi.fn();
        window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    });

    it('a Hardware ticket shows the next-step bar and its header tag; the flow is loaded', async () => {
        stubApi(REQUEST_TICKET);
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        expect(await screen.findByRole('button', { name: 'Tinjau sekarang' })).toBeInTheDocument();
        expect(screen.getByText('Hardware Request')).toBeInTheDocument();
        expect(vi.mocked(api.get)).toHaveBeenCalledWith(`/request-flow/${initialTicket.id}`);
    });

    it('an ordinary IT ticket never asks for a request flow', async () => {
        stubApi(initialTicket);
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await screen.findAllByText('Error sistem saat input data');
        expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).startsWith('/request-flow/'))).toBe(false);
        expect(screen.queryByRole('button', { name: 'Tinjau sekarang' })).toBeNull();
    });

    it('a request ticket has no generic "Batalkan tiket": withdrawing goes through the request flow', async () => {
        stubApi(REQUEST_TICKET);
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await screen.findByRole('button', { name: 'Tinjau sekarang' });
        expect(screen.queryByTitle('Batalkan tiket ini')).toBeNull();
        expect(screen.queryByText('Batalkan tiket')).toBeNull();
    });

    it('an ordinary IT ticket keeps its cancel action', async () => {
        stubApi(initialTicket);
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await screen.findAllByText('Error sistem saat input data');
        expect(screen.queryByTitle('Batalkan tiket ini') ?? screen.queryAllByText('Batalkan tiket')[0] ?? null).not.toBeNull();
    });

    it('renders a Hardware ticket without crashing when chat has a REVIEWED event (e.g. route NONE)', async () => {
        const reviewedTicket = {
            ...REQUEST_TICKET,
            messages: [
                ...REQUEST_TICKET.messages,
                {
                    id: 'msg-reviewed',
                    content: 'Bagastyo meninjau permintaan. Persetujuan: Tanpa persetujuan · Stok IT.',
                    createdAt: '2026-11-17T02:25:00.000Z',
                    isSystemMessage: true,
                    attachments: [],
                    sender: { id: 'bagas-1', fullName: 'Bagastyo', role: 'AGENT_OPERATIONAL_SUPPORT' },
                    systemEvent: {
                        v: 1,
                        actor: { id: 'bagas-1', name: 'Bagastyo' },
                        changes: [],
                        hardwareRequest: { id: 'hr-1', number: 'HR-2026-0042', phase: 'REVIEWED' },
                    },
                },
            ],
        };
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: reviewedTicket });
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...FLOW, phase: 'schedule', phaseLabel: 'Penjadwalan instalasi', route: 'NONE', hardwareSource: 'IT_STOCK' } });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        expect(await screen.findByText(/Bagastyo meninjau permintaan\. Persetujuan: Tanpa persetujuan · Stok IT\./)).toBeInTheDocument();
        expect(screen.queryByText(/TICKET DETAIL ERROR/i)).toBeNull();
    });

    it('hides Target SLA, SlaProgress, SlaStatusCard, and Perpanjang SLA while keeping Atur pengingat on request tickets', async () => {
        stubApi({ ...REQUEST_TICKET, isNonSla: true });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await screen.findByRole('button', { name: 'Tinjau sekarang' });
        expect(screen.queryByText('Target SLA')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Perpanjang SLA' })).not.toBeInTheDocument();
        expect(screen.queryByText('SLA dijeda')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Atur pengingat/i })).toBeInTheDocument();
    });

    it('request ticket in schedule phase: enables header Resolved and picking Resolved opens without-requester InstallDoneDialog without PATCH or reply', async () => {
        const user = userEvent.setup();
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'HARDWARE', flowPhase: 'schedule' } });
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({
                    data: {
                        ...FLOW,
                        phase: 'schedule',
                        phaseLabel: 'Penjadwalan instalasi',
                        route: 'NONE',
                        hardwareSource: 'IT_STOCK',
                        hardware: {
                            ...FLOW.hardware,
                            items: [{ id: 'it-1', name: 'Laptop', quantity: 1, note: null, recipient: 'Amalia', catalogId: null, fields: {}, deliveryStatus: 'ARRIVED', procurementDecision: null, vendor: null, actualCost: null, invoiceNumber: null, invoiceDate: null }],
                            schedule: { id: 's-1', slots: [{ start: '2026-11-24T02:00:00Z', end: '2026-11-24T04:00:00Z' }], chosen: null, technicianName: 'Bagastyo', status: 'PROPOSED_AWAITING_USER', resched: 0, note: null },
                        },
                    },
                });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        const resolvedButtons = await screen.findAllByRole('button', { name: 'Resolved' });
        const headerResolved = resolvedButtons.find((btn) => btn.hasAttribute('title'));
        expect(headerResolved).toBeDefined();
        expect(headerResolved).toBeEnabled();
        expect(headerResolved).toHaveAttribute('title', expect.stringMatching(/Selesaikan tanpa respons pemohon/i));

        await user.click(screen.getByRole('button', { name: 'Status: In Progress' }));
        expect(screen.queryByRole('option', { name: 'Waiting Vendor' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Selesaikan tanpa respons pemohon' })).toBeInTheDocument();
        expect(vi.mocked(api.post).mock.calls.filter(([u]) => String(u).includes('/reply'))).toHaveLength(0);
        expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
    });

    it('request ticket in appr_mgr phase: disables header Resolved with approval tooltip and blocks Status Resolved with toast', async () => {
        const user = userEvent.setup();
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'HARDWARE', flowPhase: 'appr_mgr' } });
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...FLOW, phase: 'appr_mgr', phaseLabel: 'Persetujuan atasan', route: 'MANAGER' } });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        const headerResolved = await screen.findByRole('button', { name: 'Resolved' });
        expect(headerResolved).toBeDisabled();
        expect(headerResolved).toHaveAttribute('title', expect.stringMatching(/Menunggu persetujuan atasan/i));

        await user.click(screen.getByRole('button', { name: 'Status: In Progress' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu persetujuan atasan');
        expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
    });

    it('E-Form in appr_gm phase: header Resolved opens "Berikan akses" and never PATCHes the status', async () => {
        const user = userEvent.setup();
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'EFORM', flowPhase: 'appr_gm' } });
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...FLOW, kind: 'EFORM', phase: 'appr_gm', phaseLabel: 'Menunggu GM', route: 'MANAGER_GM', hardware: undefined, eform: { formType: 'VPN', approvalMode: 'IN_APP', documentNumber: 'F/1', startDate: '2027-01-01', endDate: '2027-12-31', fields: {}, hasCredentials: false, requiresGm: true, signedUploads: [] } } });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        const headerResolved = await screen.findByRole('button', { name: 'Resolved' });
        expect(headerResolved).not.toBeDisabled();
        expect(headerResolved).toHaveAttribute('title', expect.stringMatching(/form ber-TTD/i));

        await user.click(screen.getByRole('button', { name: 'Status: In Progress' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Berikan akses' })).toBeInTheDocument();
        expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
    });

    it('request ticket in install phase: picking Resolved in Status dropdown opens the final-step InstallDoneDialog', async () => {
        const user = userEvent.setup();
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'HARDWARE', flowPhase: 'install' } });
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({
                    data: {
                        ...FLOW,
                        phase: 'install',
                        phaseLabel: 'Instalasi',
                        hardware: {
                            ...FLOW.hardware,
                            items: [{ id: 'it-1', name: 'Laptop', quantity: 1, note: null, recipient: 'Amalia', catalogId: null, fields: {}, deliveryStatus: 'ARRIVED', procurementDecision: null, vendor: null, actualCost: null, invoiceNumber: null, invoiceDate: null }],
                            schedule: { id: 's-1', slots: [{ start: '2026-11-24T02:00:00Z', end: '2026-11-24T04:00:00Z' }], chosen: 0, technicianName: 'Bagastyo', technicianId: 'bagas-1', status: 'IN_PROGRESS', resched: 0, note: null },
                        },
                    },
                });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });
        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await screen.findByRole('button', { name: 'Status: In Progress' });
        await user.click(screen.getByRole('button', { name: 'Status: In Progress' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Resolved · Tahap akhir' })).toBeInTheDocument();
        expect(vi.mocked(api.post).mock.calls.filter(([u]) => String(u).includes('/reply'))).toHaveLength(0);
        expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
    });

    it('ordinary non-request ticket: PATCH status runs before POST reply', async () => {
        const user = userEvent.setup();
        const callOrder: string[] = [];
        stubApi(initialTicket);
        vi.mocked(api.patch).mockImplementation(async () => {
            callOrder.push('patch');
            return { data: {} };
        });
        vi.mocked(api.post).mockImplementation(async (url: string) => {
            if (String(url).includes('/reply')) callOrder.push('post');
            return { data: {} };
        });

        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await user.click(await screen.findByRole('button', { name: 'Status: Open' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));
        await user.type(screen.getByPlaceholderText(/Jelaskan tindakan teknis/), 'Selesai diperbaiki');
        await user.click(screen.getByRole('button', { name: /^Selesaikan tiket$/ }));

        await waitFor(() => expect(callOrder).toEqual(['patch', 'post']));
        expect(vi.mocked(api.patch)).toHaveBeenCalledWith(`/tickets/${initialTicket.id}/status`, { status: 'RESOLVED', resolutionNote: 'Selesai diperbaiki' }, expect.anything());
    });

    it.each(['done', 'rejected'] as const)('request ticket in ended phase (%s): picking Resolved opens ResolveTicketModal and runs PATCH then reply', async (endedPhase) => {
        const user = userEvent.setup();
        const callOrder: string[] = [];
        vi.mocked(api.patch).mockImplementation(async () => {
            callOrder.push('patch');
            return { data: {} };
        });
        vi.mocked(api.post).mockImplementation(async (url: string) => {
            if (String(url).includes('/reply')) callOrder.push('post');
            return { data: {} };
        });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'HARDWARE', flowPhase: endedPhase } });
            }
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...FLOW, phase: endedPhase, phaseLabel: endedPhase === 'done' ? 'Selesai' : 'Ditolak' } });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });

        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await user.click(await screen.findByRole('button', { name: 'Status: In Progress' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));
        await user.type(screen.getByPlaceholderText(/Jelaskan tindakan teknis/), 'Tutup tiket');
        await user.click(screen.getByRole('button', { name: /^Selesaikan tiket$/ }));

        await waitFor(() => expect(callOrder).toEqual(['patch', 'post']));
        expect(vi.mocked(api.patch)).toHaveBeenCalledWith(`/tickets/${initialTicket.id}/status`, { status: 'RESOLVED', resolutionNote: 'Tutup tiket' }, expect.anything());
    });

    it('request ticket in confirm phase: picking Resolved still shows waiting-confirmation toast without PATCH or reply', async () => {
        const user = userEvent.setup();
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockImplementation((url: string) => {
            if (url === `/tickets/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...REQUEST_TICKET, status: 'IN_PROGRESS', isNonSla: true, requestKind: 'HARDWARE', flowPhase: 'confirm' } });
            }
            if (url === `/request-flow/${initialTicket.id}`) {
                return Promise.resolve({ data: { ...FLOW, phase: 'confirm', phaseLabel: 'Menunggu konfirmasi pemohon' } });
            }
            if (url === '/ticket-attributes') return Promise.resolve({ data: { categories: [], priorities: [], devices: [], software: [] } });
            if (url === '/sla-config') return Promise.resolve({ data: [] });
            if (url.includes('/requester-device')) return Promise.resolve({ data: { requesterIp: null, requesterHostname: null, recentDevices: [] } });
            return Promise.resolve({ data: [] });
        });

        renderDetailPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        await user.click(await screen.findByRole('button', { name: 'Status: In Progress' }));
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu konfirmasi pemohon');
        expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
        expect(vi.mocked(api.post).mock.calls.filter(([u]) => String(u).includes('/reply'))).toHaveLength(0);
    });
});

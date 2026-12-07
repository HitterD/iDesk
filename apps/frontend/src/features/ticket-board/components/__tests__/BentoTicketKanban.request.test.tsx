import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import api from '@/lib/api';
import { BentoTicketKanban } from '../BentoTicketKanban';
import { REQUEST_FLOW_FINAL_STEP_CODE } from '../request-flow/requestFinalStep';

const mocks = vi.hoisted(() => ({
    tickets: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(async (url: string) => {
            if (url === '/tickets') return { data: mocks.tickets };
            if (url.startsWith('/request-flow/')) {
                return {
                    data: {
                        kind: 'HARDWARE',
                        phase: 'install',
                        phaseLabel: 'Instalasi',
                        route: 'NONE',
                        managerId: null,
                        gmId: null,
                        hardwareSource: 'IT_STOCK',
                        returnedReason: null,
                        rescheduleCount: 0,
                        documentVersion: 1,
                        revisions: [],
                        viewerRoleInFlow: 'ICT',
                        hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] },
                    },
                };
            }
            return { data: [] };
        }),
        patch: vi.fn(),
        post: vi.fn(),
    },
}));

vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/socket', () => ({ useSocket: () => ({ isConnected: true }) }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'AGENT', fullName: 'Agent Me' } }) }));
vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/slaCountdown')>(),
    useSlaClock: () => null,
}));
vi.mock('@/components/ui/TicketQuickPreview', () => ({
    TicketQuickPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@hello-pangea/dnd', () => ({
    DragDropContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Droppable: ({ children }: { children: Function }) => children({ innerRef: vi.fn(), droppableProps: {}, placeholder: null }, { isDraggingOver: false }),
    Draggable: ({ children }: { children: Function }) => children({ innerRef: vi.fn(), draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));

function renderKanban() {
    return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter>
                <BentoTicketKanban />
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

const defaultGet = async (url: string) => {
    if (url === '/tickets') return { data: mocks.tickets };
    if (url.startsWith('/request-flow/')) {
        return {
            data: {
                kind: 'HARDWARE',
                phase: 'install',
                phaseLabel: 'Instalasi',
                route: 'NONE',
                managerId: null,
                gmId: null,
                hardwareSource: 'IT_STOCK',
                returnedReason: null,
                rescheduleCount: 0,
                documentVersion: 1,
                revisions: [],
                viewerRoleInFlow: 'ICT',
                hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] },
            },
        };
    }
    return { data: [] };
};

describe('BentoTicketKanban request-flow & 409 handling', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(api.get).mockImplementation(defaultGet);
        window.HTMLElement.prototype.scrollIntoView = vi.fn();
    });

    it('request ticket in schedule phase: preview status hides Waiting Vendor and selecting Resolved opens without-requester dialog', async () => {
        const user = userEvent.setup();
        mocks.tickets = [{
            id: 't-sched', ticketNumber: 'HW-1', title: 'Laptop Baru', status: 'IN_PROGRESS', priority: 'MEDIUM',
            requestKind: 'HARDWARE', flowPhase: 'schedule', flowScheduleAwaitingUser: true,
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        vi.mocked(api.get).mockImplementation(async (url: string) => {
            if (url === '/request-flow/t-sched') {
                return {
                    data: {
                        kind: 'HARDWARE', phase: 'schedule', phaseLabel: 'Penjadwalan instalasi', route: 'NONE',
                        managerId: null, gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: null,
                        rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
                        hardware: { requestId: 'hr-1', requestNumber: 'HW-1', division: 'QC', recipients: [], items: [{ id: 'it-1', name: 'Laptop', quantity: 1, deliveryStatus: 'ARRIVED' }], schedule: null, assets: [] },
                    },
                };
            }
            return defaultGet(url);
        });
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-1' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));

        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        expect(screen.queryByRole('option', { name: 'Waiting Vendor' })).not.toBeInTheDocument();
        await user.click(await screen.findByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Selesaikan tanpa respons pemohon' })).toBeInTheDocument();
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('request ticket in appr_mgr phase: preview selecting Resolved shows next-step toast without PATCH', async () => {
        const user = userEvent.setup();
        mocks.tickets = [{
            id: 't-mgr', ticketNumber: 'HW-MGR', title: 'Laptop Atasan', status: 'IN_PROGRESS', priority: 'MEDIUM',
            requestKind: 'HARDWARE', flowPhase: 'appr_mgr',
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-MGR' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));

        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        await user.click(await screen.findByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu persetujuan atasan');
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('handles 409 REQUEST_FLOW_FINAL_STEP_REQUIRED in Kanban by opening RequestFinalStepModal when phase is install', async () => {
        const user = userEvent.setup();
        // Simulate stale cache missing requestKind/flowPhase so PATCH runs and hits backend 409
        mocks.tickets = [{
            id: 't-stale', ticketNumber: 'HW-2', title: 'Monitor Baru', status: 'IN_PROGRESS', priority: 'MEDIUM',
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        vi.mocked(api.patch).mockRejectedValue({
            response: {
                status: 409,
                data: {
                    code: REQUEST_FLOW_FINAL_STEP_CODE,
                    phase: 'install',
                    message: 'Tiket permintaan diselesaikan lewat tahap akhir pemasangan.',
                },
            },
        });
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-2' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));
        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        await user.click(await screen.findByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Resolved · Tahap akhir' })).toBeInTheDocument();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('handles 409 REQUEST_FLOW_FINAL_STEP_REQUIRED in Kanban for earlier phase with next-step toast', async () => {
        const user = userEvent.setup();
        mocks.tickets = [{
            id: 't-stale-deliv', ticketNumber: 'HW-3', title: 'Keyboard', status: 'IN_PROGRESS', priority: 'MEDIUM',
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        vi.mocked(api.patch).mockRejectedValue({
            response: {
                status: 409,
                data: {
                    code: REQUEST_FLOW_FINAL_STEP_CODE,
                    phase: 'delivery',
                    message: 'Belum bisa diselesaikan: tandai barang tiba terlebih dahulu.',
                },
            },
        });
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-3' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));
        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        fireEvent.click(await screen.findByRole('option', { name: 'Resolved' }));

        await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Tandai barang tiba'));
        expect(toast.error).not.toHaveBeenCalled();
    });

    it.each(['done', 'rejected'] as const)('request ticket in ended phase (%s): selecting Resolved sends PATCH status directly', async (endedPhase) => {
        const user = userEvent.setup();
        mocks.tickets = [{
            id: `t-${endedPhase}`, ticketNumber: 'HW-END', title: 'Selesai Flow', status: 'IN_PROGRESS', priority: 'MEDIUM',
            requestKind: 'HARDWARE', flowPhase: endedPhase,
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        vi.mocked(api.patch).mockResolvedValue({ data: {} });
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-END' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));
        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        await user.click(await screen.findByRole('option', { name: 'Resolved' }));

        await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/tickets/t-${endedPhase}/status`, { status: 'RESOLVED' }, { skipToast: true }));
    });

    it('request ticket in confirm phase: selecting Resolved shows waiting-confirmation toast without PATCH', async () => {
        const user = userEvent.setup();
        mocks.tickets = [{
            id: 't-confirm', ticketNumber: 'HW-CONF', title: 'Confirm Flow', status: 'IN_PROGRESS', priority: 'MEDIUM',
            requestKind: 'HARDWARE', flowPhase: 'confirm',
            assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
        renderKanban();

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #HW-CONF' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));
        const [statusTrigger] = await screen.findAllByRole('combobox');
        await user.click(statusTrigger);
        await user.click(await screen.findByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu konfirmasi pemohon');
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('shows "Jadwal terlewat" on kanban card when installScheduleMissed is set (#7)', async () => {
        mocks.tickets = [{
            id: 't-missed', ticketNumber: 'HW-MISS', title: 'Printer Cabang', status: 'IN_PROGRESS', priority: 'MEDIUM',
            requestKind: 'HARDWARE', flowPhase: 'install', flowPhaseLabel: 'Instalasi',
            installScheduledAt: '2026-11-25T02:00:00Z', installScheduleMissed: true,
            createdAt: '2026-10-20T01:00:00Z',
        }];
        renderKanban();

        expect(await screen.findByText('Jadwal terlewat')).toBeInTheDocument();
    });

    it('renders "Ditutup tanpa pemberian akses" on kanban card when E-Form is administratively closed', async () => {
        mocks.tickets = [{
            id: 't-admin-close', ticketNumber: 'EF-CLOSE', title: 'VPN Tanpa TTD', status: 'CLOSED', priority: 'MEDIUM',
            requestKind: 'EFORM', flowPhase: 'rejected', flowPhaseLabel: 'Ditutup tanpa pemberian akses',
            administrativeClosureReason: 'Bukti TTD tidak diterima',
            createdAt: '2026-10-20T01:00:00Z',
        }];
        renderKanban();

        expect(await screen.findByText('Ditutup tanpa pemberian akses')).toBeInTheDocument();
        expect(screen.queryByText('Selesai')).toBeNull();
    });

    it('does not render "Ditutup tanpa pemberian akses" on kanban card when rejected without administrative closure marker', async () => {
        mocks.tickets = [{
            id: 't-rejected', ticketNumber: 'EF-REJ', title: 'VPN Ditolak Atasan', status: 'CLOSED', priority: 'MEDIUM',
            requestKind: 'EFORM', flowPhase: 'rejected', flowPhaseLabel: 'Ditolak',
            createdAt: '2026-10-20T01:00:00Z',
        }];
        renderKanban();

        expect(await screen.findByText('VPN Ditolak Atasan')).toBeInTheDocument();
        expect(screen.queryByText('Ditutup tanpa pemberian akses')).toBeNull();
    });
});

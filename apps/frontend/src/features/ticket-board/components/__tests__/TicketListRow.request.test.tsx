vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/slaCountdown')>(),
    useSlaClock: () => null,
}));
vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: () => null }));
vi.mock('../request-flow/qrReader', () => ({ readQrInBrowser: async () => null }));
vi.mock('@/components/ui/TicketQuickPreview', () => ({
    TicketQuickPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import api from '@/lib/api';
import { TicketListRow, type TicketRowData } from '../TicketListRow';

afterEach(cleanup);

const base: TicketRowData = {
    id: 't-1', ticketNumber: '221126-QC-0035', title: 'Akses VPN', description: 'x', category: 'GENERAL', status: 'IN_PROGRESS',
    priority: 'MEDIUM', source: 'WEB', isOverdue: false,
    slaTarget: new Date(Date.now() + 8 * 3_600_000).toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    user: { id: 'u-1', fullName: 'Andi', department: { name: 'QC' } },
};

const renderRow = (ticket: TicketRowData) => render(
    <MemoryRouter>
        <TicketListRow ticket={ticket} index={0} showSiteColumn={false} canEdit={false} isSelected={false} agents={[]}
            onSelect={vi.fn()} onUpdatePriority={vi.fn()} onUpdateStatus={vi.fn()} onAssign={vi.fn()} />
    </MemoryRouter>,
);

describe('TicketListRow request tickets', () => {
    it('shows the type tag next to the number, stage in the SLA column, and "Tanpa SLA" under the status', () => {
        const { container } = renderRow({
            ...base,
            requestKind: 'EFORM',
            flowPhase: 'appr_mgr',
            flowPhaseLabel: 'Menunggu Atasan',
            flowPhaseSince: new Date().toISOString(),
            flowPaused: false,
        });
        expect(screen.getAllByText('E-Form').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Menunggu Atasan').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Tanpa SLA').length).toBeGreaterThan(0);
        expect(container.querySelector('.queue-status-cell .queue-nosla')).toHaveTextContent('Tanpa SLA');
        expect(container.querySelector('.sla-cell.is-stage')).not.toBeNull();
    });

    it('shows neutral stage and age pill instead of Dijeda or overdue even if legacy SLA flags remain', () => {
        const { container } = renderRow({
            ...base,
            requestKind: 'HARDWARE',
            flowPhase: 'delivery',
            flowPhaseLabel: 'Menunggu barang tiba',
            flowPhaseSince: new Date(Date.now() - 8 * 86_400_000).toISOString(),
            flowPaused: true,
            isOverdue: true,
        });
        expect(screen.queryByText('Dijeda')).toBeNull();
        expect(screen.getAllByText('Menunggu barang tiba').length).toBeGreaterThan(0);
        expect(screen.getAllByText('8 hari · lama').length).toBeGreaterThan(0);
        expect(container.querySelector('.sla-cell.is-stage.is-long')).not.toBeNull();
        expect(container.querySelector('.sla-cell.is-late')).toBeNull();
    });

    it('marks the row with the action I must take, named after the step, in the ticket cell', () => {
        const { container } = renderRow({ ...base, requestKind: 'HARDWARE', flowPhase: 'review', flowPhaseLabel: 'Review IT', flowPaused: false, needsMyAction: true });
        expect(screen.queryByText('Giliran Anda')).toBeNull();
        const marks = screen.getAllByText('Tinjau permintaan');
        expect(marks.length).toBeGreaterThan(0);
        expect(marks.every((m) => m.closest('.queue-status-cell') === null)).toBe(true);
        expect(container.querySelector('.queue-title-cell .queue-act-needed')).not.toBeNull();
    });

    it('no action marker when it is not my turn', () => {
        renderRow({ ...base, requestKind: 'HARDWARE', flowPhase: 'review', flowPhaseLabel: 'Review IT', flowPaused: false, needsMyAction: false });
        expect(screen.queryByText('Tinjau permintaan')).toBeNull();
    });

    it('an ordinary IT ticket shows no tag, phase or Tanpa SLA', () => {
        renderRow(base);
        expect(screen.queryByText('Hardware')).toBeNull();
        expect(screen.queryByText('E-Form')).toBeNull();
        expect(screen.queryByText('Dijeda')).toBeNull();
        expect(screen.queryByText('Tanpa SLA')).toBeNull();
    });

    it('request ticket in schedule phase: picking Resolved opens RequestFinalStepModal in withoutRequester mode and skips onUpdateStatus', async () => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        const onUpdateStatus = vi.fn().mockResolvedValue(undefined);
        vi.mocked(api.get).mockResolvedValue({
            data: {
                kind: 'HARDWARE', phase: 'schedule', phaseLabel: 'Penjadwalan instalasi', route: 'NONE', managerId: null, gmId: null,
                hardwareSource: 'NON_BUDGET', returnedReason: null, rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
                hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [{ id: 'it-1', name: 'Laptop', quantity: 1, deliveryStatus: 'ARRIVED' }], schedule: null, assets: [] },
            },
        });
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <MemoryRouter>
                    <TicketListRow
                        ticket={{ ...base, requestKind: 'HARDWARE', flowPhase: 'schedule', flowPhaseLabel: 'Penjadwalan instalasi' }}
                        index={0}
                        showSiteColumn={false}
                        canEdit
                        isSelected={false}
                        agents={[]}
                        onSelect={vi.fn()}
                        onUpdatePriority={vi.fn()}
                        onUpdateStatus={onUpdateStatus}
                        onAssign={vi.fn()}
                    />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        expect(screen.queryByRole('option', { name: 'Waiting Vendor' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Selesaikan tanpa respons pemohon' })).toBeInTheDocument();
        expect(onUpdateStatus).not.toHaveBeenCalled();
    });

    it('request ticket in appr_mgr phase: picking Resolved shows next-step toast and skips onUpdateStatus', async () => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        const onUpdateStatus = vi.fn().mockResolvedValue(undefined);
        render(
            <MemoryRouter>
                <TicketListRow
                    ticket={{ ...base, requestKind: 'HARDWARE', flowPhase: 'appr_mgr', flowPhaseLabel: 'Persetujuan atasan' }}
                    index={0}
                    showSiteColumn={false}
                    canEdit
                    isSelected={false}
                    agents={[]}
                    onSelect={vi.fn()}
                    onUpdatePriority={vi.fn()}
                    onUpdateStatus={onUpdateStatus}
                    onAssign={vi.fn()}
                />
            </MemoryRouter>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu persetujuan atasan');
        expect(onUpdateStatus).not.toHaveBeenCalled();
    });

    it('request ticket waiting on a signature: picking Resolved lists the requester\'s file and stores nothing by itself', async () => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        vi.stubGlobal('fetch', vi.fn(async () => new Response('%PDF')));
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.endsWith('/messages')
                ? [{ id: 'm-1', createdAt: '2026-12-22T01:10:00Z', sender: { id: 'u-1', fullName: 'Andi' }, attachments: ['/uploads/ttd.pdf'] }]
                : {
                    kind: 'EFORM', phase: 'appr_gm', phaseLabel: 'Menunggu GM', route: 'MANAGER_GM', managerId: null, gmId: null,
                    hardwareSource: null, returnedReason: null, rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
                    eform: { formType: 'VPN', approvalMode: 'IN_APP', documentNumber: 'F/1', startDate: '2027-01-01', endDate: '2027-12-31', fields: {}, hasCredentials: false, requiresGm: true, signedUploads: [] },
                },
        }));
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <MemoryRouter>
                    <TicketListRow ticket={{ ...base, requestKind: 'EFORM', flowPhase: 'appr_gm' }} index={0} showSiteColumn={false} canEdit
                        isSelected={false} agents={[]} onSelect={vi.fn()} onUpdatePriority={vi.fn()} onUpdateStatus={vi.fn()} onAssign={vi.fn()} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('radio', { name: /ttd\.pdf/, checked: false })).toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Berikan akses' })).toBeInTheDocument();
        expect(api.post).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('request ticket in install phase: picking Resolved opens RequestFinalStepModal (InstallDoneDialog)', async () => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        const onUpdateStatus = vi.fn().mockResolvedValue(undefined);
        vi.mocked(api.get).mockResolvedValue({
            data: {
                kind: 'HARDWARE', phase: 'install', phaseLabel: 'Instalasi', route: 'NONE', managerId: null, gmId: null,
                hardwareSource: 'IT_STOCK', returnedReason: null, rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
                hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] },
            },
        });
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <MemoryRouter>
                    <TicketListRow
                        ticket={{ ...base, requestKind: 'HARDWARE', flowPhase: 'install', flowPhaseLabel: 'Instalasi' }}
                        index={0}
                        showSiteColumn={false}
                        canEdit
                        isSelected={false}
                        agents={[]}
                        onSelect={vi.fn()}
                        onUpdatePriority={vi.fn()}
                        onUpdateStatus={onUpdateStatus}
                        onAssign={vi.fn()}
                    />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(await screen.findByRole('dialog', { name: 'Resolved · Tahap akhir' })).toBeInTheDocument();
        expect(onUpdateStatus).not.toHaveBeenCalled();
    });

    it.each(['done', 'rejected'] as const)('request ticket in ended phase (%s): picking Resolved opens ResolveTicketModal and calls onUpdateStatus', async (endedPhase) => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        const onUpdateStatus = vi.fn().mockResolvedValue(undefined);
        render(
            <MemoryRouter>
                <TicketListRow
                    ticket={{ ...base, requestKind: 'HARDWARE', flowPhase: endedPhase }}
                    index={0}
                    showSiteColumn={false}
                    canEdit
                    isSelected={false}
                    agents={[]}
                    onSelect={vi.fn()}
                    onUpdatePriority={vi.fn()}
                    onUpdateStatus={onUpdateStatus}
                    onAssign={vi.fn()}
                />
            </MemoryRouter>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        await user.click(screen.getByRole('option', { name: 'Resolved' }));
        await user.type(screen.getByPlaceholderText(/Jelaskan tindakan teknis/), 'Selesai diperbaiki');
        await user.click(screen.getByRole('button', { name: /^Selesaikan tiket$/ }));

        expect(onUpdateStatus).toHaveBeenCalledWith('t-1', 'RESOLVED', 'Selesai diperbaiki', []);
    });

    it('request ticket in confirm phase: picking Resolved shows waiting-confirmation toast without calling onUpdateStatus', async () => {
        vi.clearAllMocks();
        const user = userEvent.setup();
        const onUpdateStatus = vi.fn().mockResolvedValue(undefined);
        render(
            <MemoryRouter>
                <TicketListRow
                    ticket={{ ...base, requestKind: 'HARDWARE', flowPhase: 'confirm' }}
                    index={0}
                    showSiteColumn={false}
                    canEdit
                    isSelected={false}
                    agents={[]}
                    onSelect={vi.fn()}
                    onUpdatePriority={vi.fn()}
                    onUpdateStatus={onUpdateStatus}
                    onAssign={vi.fn()}
                />
            </MemoryRouter>,
        );
        const statusTriggers = screen.getAllByRole('button', { name: 'Status: In Progress' });
        await user.click(statusTriggers[statusTriggers.length - 1]);
        await user.click(screen.getByRole('option', { name: 'Resolved' }));

        expect(toast.info).toHaveBeenCalledWith('Menunggu konfirmasi pemohon');
        expect(onUpdateStatus).not.toHaveBeenCalled();
    });

    it('shows "Ditutup tanpa pemberian akses" and ICT reason tooltip for administratively closed E-Form rows instead of "Selesai"', () => {
        renderRow({
            ...base,
            status: 'CLOSED',
            requestKind: 'EFORM',
            flowPhase: 'rejected',
            flowPhaseLabel: 'Ditutup tanpa pemberian akses',
            administrativeClosureReason: 'Bukti TTD tidak diterima',
        });
        expect(screen.getAllByText('Ditutup tanpa pemberian akses').length).toBeGreaterThan(0);
        expect(screen.queryByText('Selesai')).toBeNull();
        expect(screen.getAllByTitle(/Bukti TTD tidak diterima/).length).toBeGreaterThan(0);
    });

    it('keeps ordinary rejected E-Form rows distinct from administrative closure', () => {
        renderRow({
            ...base,
            status: 'CANCELLED',
            requestKind: 'EFORM',
            flowPhase: 'rejected',
            flowPhaseLabel: 'Ditolak',
        });
        expect(screen.queryByText('Ditutup tanpa pemberian akses')).toBeNull();
        expect(screen.getAllByText('Dibatalkan').length).toBeGreaterThan(0);
    });
});

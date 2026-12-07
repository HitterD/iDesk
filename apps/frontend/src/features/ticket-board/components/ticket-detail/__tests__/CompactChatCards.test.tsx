import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EFormRequestCard } from '../../ticket-eform/EFormRequestCard';
import { HardwareRequestCard } from '../../ticket-hardware/HardwareRequestCard';
import type { TicketEFormRequest } from '../../ticket-eform/eformFlow';
import type { TicketHardwareRequest } from '../../ticket-hardware/hardwareFlow';

const narrowState = vi.hoisted(() => ({ matches: true }));

vi.mock('@/hooks/useMediaQuery', () => ({
    useMediaQuery: (query: string) => (query.includes('1439') ? narrowState.matches : false),
}));
vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'u-1', role: 'USER', fullName: 'Ngo Sri Sundari' } }),
}));
vi.mock('@/lib/api', () => ({
    default: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const eformBase: TicketEFormRequest = {
    id: 'ef-1',
    code: '#3F2A9C1B',
    formType: 'VPN',
    documentNumber: 'F/ICT/04/0026',
    status: 'AWAITING_SIGNED_UPLOAD',
    approvalMode: 'PAPER_UPLOAD',
    note: 'Akses VPN',
    requesterId: 'u-1',
    proposedBy: { id: 'a-1', name: 'Agen' },
    approverName: null,
    rejectionReason: null,
    createdAt: '2026-12-05T02:00:00Z',
    submittedAt: '2026-12-05T02:00:00Z',
    resolvedAt: null,
    signedUploads: [],
};

const hardwareBase: TicketHardwareRequest = {
    id: 'hr-1',
    requestNumber: 'HR-2026-0031',
    status: 'DRAFT',
    requestType: 'HARDWARE_INSTALLATION',
    justification: 'PC lama sering mati sendiri',
    rejectReason: null,
    requesterId: 'u-1',
    proposedBy: { id: 'a-1', name: 'Agen' },
    items: [{ name: 'PC AIO', category: 'COMPUTER', quantity: 1 }],
    schedule: null,
    createdAt: '2026-12-05T02:00:00Z',
    submittedAt: null,
    approvedAt: null,
    procuredAt: null,
    installMarkedDoneAt: null,
    completedAt: null,
};

const wrap = (ui: React.ReactElement) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
);

describe('Compact chat cards below 1440 px', () => {
    beforeEach(() => {
        narrowState.matches = true;
    });
    afterEach(cleanup);

    it('renders SimpleEFormCard in compact 1-row mode below 1440 px and expands on "Lihat detail"', () => {
        wrap(
            <EFormRequestCard
                event={{ id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'SUBMITTED' }}
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester
                eformBasePath="/client/eform-access"
                request={eformBase}
            />,
        );

        const card = screen.getByRole('article', { name: /E-Form F\/ICT\/04\/0026/ });
        expect(card).toHaveClass('cc-mini');
        expect(screen.queryByRole('list', { name: 'Progres E-Form' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Lihat detail' }));
        expect(screen.getByRole('list', { name: 'Progres E-Form' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tutup' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
        expect(screen.queryByRole('list', { name: 'Progres E-Form' })).not.toBeInTheDocument();
    });

    it('renders standard EFormRequestCard in compact mode below 1440 px and full mode >= 1440 px', () => {
        const { unmount } = wrap(
            <EFormRequestCard
                event={{ id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'PROPOSED' }}
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester
                eformBasePath="/client/eform-access"
                request={{ ...eformBase, approvalMode: 'IN_APP', status: 'DRAFT' }}
            />,
        );

        expect(screen.getByRole('article', { name: /Usulan Akses VPN/ })).toHaveClass('cc-mini');
        expect(screen.queryByRole('link', { name: /Lengkapi & tanda tangani/ })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Lihat detail' }));
        expect(screen.getByRole('link', { name: /Lengkapi & tanda tangani/ })).toBeInTheDocument();
        unmount();

        narrowState.matches = false;
        wrap(
            <EFormRequestCard
                event={{ id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'PROPOSED' }}
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester
                eformBasePath="/client/eform-access"
                request={{ ...eformBase, approvalMode: 'IN_APP', status: 'DRAFT' }}
            />,
        );
        expect(screen.getByRole('article', { name: /Usulan Akses VPN/ })).not.toHaveClass('cc-mini');
        expect(screen.getByRole('link', { name: /Lengkapi & tanda tangani/ })).toBeInTheDocument();
    });

    it('renders HardwareRequestCard in compact mode below 1440 px and expands on "Lihat detail"', () => {
        wrap(
            <HardwareRequestCard
                event={{ id: 'hr-1', number: 'HR-2026-0031', phase: 'PROPOSED' }}
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester
                hardwareBasePath="/client/hardware-requests"
                request={hardwareBase}
            />,
        );

        const card = screen.getByRole('article', { name: /Usulan hardware HR-2026-0031/ });
        expect(card).toHaveClass('cc-mini');
        expect(screen.queryByText('PC lama sering mati sendiri')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Lihat detail' }));
        expect(screen.getByText('PC lama sering mati sendiri')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Setujui & ajukan' })).toBeInTheDocument();
    });

    it('renders Hardware HandoverChatCard in withoutRequester mode with notes and without empty photo/signature boxes', () => {
        wrap(
            <HardwareRequestCard
                event={{
                    id: 'hr-1',
                    number: 'HR-2026-0027',
                    phase: 'INSTALLED',
                    withoutRequester: true,
                    notes: 'Pemohon cuti panjang, perangkat dipasang di meja kerja.',
                    items: [{ name: 'Laptop', quantity: 1, codes: ['AST-0027'] }],
                }}
                actorName="Bagastyo"
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester={false}
                hardwareBasePath="/hardware-requests"
            />,
        );

        expect(screen.getAllByText(/Diselesaikan ICT tanpa respons pemohon: Pemohon cuti panjang, perangkat dipasang di meja kerja\./).length).toBeGreaterThan(0);
        expect(screen.queryByText('Foto serah terima')).not.toBeInTheDocument();
        expect(screen.queryByText('Ditandatangani digital')).not.toBeInTheDocument();
        expect(screen.getByText('AST-0027')).toBeInTheDocument();
    });

    it('renders the administrative closure and its reason without implying active access', () => {
        wrap(
            <EFormRequestCard
                event={{
                    id: 'ef-1',
                    code: '#3F2A9C1B',
                    formType: 'VPN',
                    phase: 'CLOSED_WITHOUT_ACCESS',
                }}
                reason="Bukti tanda tangan belum diterima."
                actorName="Bagastyo"
                createdAt="2026-12-05T02:00:00Z"
                ticketId="t-1"
                isRequester={false}
                eformBasePath="/eform-access"
            />,
        );

        expect(screen.getByText(/ditutup tanpa pemberian akses/i)).toBeInTheDocument();
        expect(screen.getByText(/Bukti tanda tangan belum diterima/)).toBeInTheDocument();
        expect(screen.queryByText(/akses aktif|menunggu konfirmasi/i)).not.toBeInTheDocument();
    });
});

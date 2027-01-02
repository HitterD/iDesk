import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EFormProgress, EFormRequestCard } from '../EFormRequestCard';
import type { TicketEFormRequest } from '../eformFlow';

const api = vi.hoisted(() => ({ cancel: vi.fn(() => Promise.resolve()) }));
vi.mock('../api', () => ({ ticketEFormApi: api }));
vi.mock('../../request-flow/useRequestFlow', () => ({
    useRequestFlow: () => ({ data: undefined }),
    useRequestFlowAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
    flowCalls: {},
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const request: TicketEFormRequest = {
    id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', status: 'DRAFT', note: 'WFH, perlu remote ke PC kantor', requesterId: 'u-1',
    proposedBy: { id: 'a-1', name: 'Agen' }, approverName: null, rejectionReason: null,
    createdAt: '2026-10-24T06:00:00Z', submittedAt: null, resolvedAt: null,
};
const proposed = { id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'PROPOSED' as const };

const renderCard = (props: Partial<React.ComponentProps<typeof EFormRequestCard>> = {}) => render(
    <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
            <EFormRequestCard event={proposed} createdAt="2026-10-24T06:00:00Z" ticketId="t-1" isRequester
                eformBasePath="/client/eform-access" request={request} actorName="Agen" {...props} />
        </MemoryRouter>
    </QueryClientProvider>,
);

describe('EFormRequestCard', () => {
    beforeEach(() => vi.clearAllMocks());

    it('sends the requester to sign the prefilled e-form and back to the ticket', () => {
        renderCard();
        expect(screen.getByText('WFH, perlu remote ke PC kantor')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Lengkapi & tanda tangani/ }))
            .toHaveAttribute('href', '/client/eform-access/new?proposal=ef-1&ticket=t-1');
    });

    it('lets the requester decline after confirming', async () => {
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Tolak' }));
        fireEvent.click(screen.getByRole('button', { name: 'Ya, tolak' }));
        await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('ef-1', expect.anything()));
    });

    it('lets IT withdraw, not sign', () => {
        renderCard({ isRequester: false });
        expect(screen.queryByRole('link', { name: /tanda tangani/ })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tarik usulan' })).toBeInTheDocument();
    });

    it('follows the request once signed, and shows the agent ICT\'s next step', () => {
        renderCard({ isRequester: false, request: { ...request, status: 'PENDING_ICT' } });
        expect(screen.getByRole('list', { name: 'Progres akses E-Form' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Proses akses/ })).toHaveAttribute('href', '/client/eform-access/ef-1');
    });

    it('shows the running document number once the form is submitted', () => {
        renderCard({ isRequester: false, request: { ...request, status: 'PENDING_MANAGER', documentNumber: 'F/ICT/04/0012' } });
        expect(screen.getByText(/No\. F\/ICT\/04\/0012/)).toBeInTheDocument();
    });

    it('says the ticket was closed only when granting the access really closed it', () => {
        const { unmount } = renderCard({ event: { ...proposed, phase: 'GRANTED' }, ticketMove: 'closed' });
        expect(screen.getByText(/aktif\. Tiket ditutup otomatis/)).toBeInTheDocument();
        unmount();
        // Another request of the ticket is still running: the line must not claim the ticket closed.
        renderCard({ event: { ...proposed, phase: 'GRANTED' }, ticketMove: null });
        expect(screen.queryByText(/ditutup otomatis/)).not.toBeInTheDocument();
    });

    it('shows the GM step line', () => {
        renderCard({ event: { ...proposed, phase: 'GM_APPROVED' } });
        expect(screen.getByText(/disetujui GM/)).toBeInTheDocument();
    });

    it('renders delegated SUBMITTED fallback line accurately using creator/requester content', () => {
        const { unmount } = renderCard({
            event: { ...proposed, phase: 'SUBMITTED' },
            actorName: 'Nadia Kusuma',
            content: 'System: Nadia Kusuma membuat Akses VPN untuk Rina Kirana',
        });
        expect(screen.getByText(/Nadia Kusuma membuat Akses VPN untuk Rina Kirana/)).toBeInTheDocument();
        expect(screen.queryByText(/ditandatangani dan diajukan pemohon/i)).toBeNull();
        unmount();

        renderCard({
            event: { ...proposed, phase: 'SUBMITTED' },
            actorName: 'Nadia Kusuma',
        });
        expect(screen.getByText(/diajukan/)).toBeInTheDocument();
        expect(screen.queryByText(/ditandatangani dan diajukan pemohon/i)).toBeNull();
    });

    it('keeps the step labels out of the narrow sidebar bar but available to screen readers', () => {
        const { container } = render(<EFormProgress request={{ formType: 'VPN', status: 'PENDING_GM' }} compact />);
        const bar = container.querySelector('ol')!;
        expect(bar).toHaveClass('is-compact');
        expect(bar.querySelectorAll('li')).toHaveLength(5);
        expect(bar.querySelector('li[aria-current="step"]')).toHaveAttribute('title', 'Persetujuan GM');
    });

    it('renders later steps as one line with the reason', () => {
        renderCard({ event: { ...proposed, phase: 'REJECTED' }, reason: 'Tidak sesuai kebijakan' });
        expect(screen.getByText(/ditolak/)).toBeInTheDocument();
        expect(screen.getByText('“Tidak sesuai kebijakan”')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Akses VPN #3F2A9C1B' })).toHaveAttribute('href', '/client/eform-access/ef-1');
    });

    it.each([
        ['REVIEWED', 'Bagastyo meninjau permintaan. Persetujuan: Tanpa persetujuan.', 'Bagastyo meninjau permintaan. Persetujuan: Tanpa persetujuan.'],
        ['REVIEWED', undefined, 'ditinjau tim IT'],
        ['SIGNED', undefined, 'ditandatangani penyetuju'],
        ['RETURNED', undefined, 'dikembalikan ke IT untuk diubah'],
        ['REMINDED', undefined, 'pengingat persetujuan dikirim'],
        ['FULFILLED', undefined, 'akses diberikan'],
        ['CONFIRMED', undefined, 'dikonfirmasi selesai'],
        ['ISSUE_REPORTED', undefined, 'dilaporkan belum berfungsi'],
    ] as const)('renders %s phase line without crashing', (phase, content, expected) => {
        renderCard({ event: { ...proposed, phase }, content });
        expect(screen.getByText(new RegExp(expected))).toBeInTheDocument();
    });

    it('shows status sentences for PENDING_REVIEW and AWAITING_CONFIRMATION', () => {
        const { unmount } = renderCard({ isRequester: false, request: { ...request, status: 'PENDING_REVIEW' } });
        expect(screen.getByText('Menunggu review IT')).toBeInTheDocument();
        unmount();
        renderCard({ isRequester: true, request: { ...request, status: 'AWAITING_CONFIRMATION' } });
        expect(screen.getByText('Akses diberikan, menunggu konfirmasi pemohon')).toBeInTheDocument();
    });

    it('falls back safely when a future e-form phase is unknown', () => {
        renderCard({ event: { ...proposed, phase: 'FUTURE_PHASE' as never } });
        expect(screen.getByText(/diperbarui/)).toBeInTheDocument();
    });

    it('renders signature source label on fulfillment/signature phase lines', () => {
        renderCard({ event: { ...proposed, phase: 'FULFILLED' }, signatureSource: 'upload' });
        expect(screen.getByText('memakai unggah gambar')).toBeInTheDocument();
    });

    it('renders SimpleEFormCard on SUBMITTED when approvalMode is PAPER_UPLOAD with revision reason, version history, and ICT/requester buttons', () => {
        const paperReq: TicketEFormRequest = {
            ...request,
            documentNumber: 'F/ICT/04/0201',
            status: 'AWAITING_SIGNED_UPLOAD',
            approvalMode: 'PAPER_UPLOAD',
            signedUploads: [
                {
                    id: 'up-1',
                    version: 1,
                    status: 'REVISION_REQUESTED',
                    revisionReason: 'TTD atasan kurang jelas',
                    uploadedById: 'u-1',
                    reviewedById: 'it-1',
                    reviewedByName: 'Bagastyo',
                    reviewedAt: '2026-12-04T09:00:00Z',
                    createdAt: '2026-12-04T08:00:00Z',
                    files: [{ id: 'f-1', storedName: 'a.pdf', fileName: 'form-ttd-v1.pdf', mimeType: 'application/pdf', sizeBytes: 12000 }],
                },
            ],
        };
        const { unmount } = renderCard({
            event: { id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'SUBMITTED' },
            request: paperReq,
            isRequester: true,
        });
        expect(screen.getByText('Revisi diminta')).toBeInTheDocument();
        expect(screen.getByText(/TTD atasan kurang jelas/)).toBeInTheDocument();
        expect(screen.getByText('v1')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Upload ulang/ })).toBeInTheDocument();
        unmount();

        renderCard({
            event: { id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'SUBMITTED' },
            request: {
                ...paperReq,
                status: 'PENDING_ICT',
                signedUploads: [
                    { ...paperReq.signedUploads![0], id: 'up-2', version: 2, status: 'PENDING_REVIEW', revisionReason: null },
                    { ...paperReq.signedUploads![0], id: 'up-1', version: 1, status: 'SUPERSEDED', revisionReason: null },
                ],
            },
            isRequester: false,
        });
        expect(screen.getByText('Menunggu pemberian akses')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Riwayat versi · 1 sebelumnya/ }));
        expect(screen.getByText('Digantikan')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Minta revisi/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Form valid/ })).toBeInTheDocument();
    });

    it('renders administrative closure distinctly on ProposalCard, SimpleEFormCard, and PhaseLine with ICT reason', () => {
        const { unmount } = renderCard({
            event: { ...proposed, phase: 'CLOSED_WITHOUT_ACCESS' },
            ticketMove: 'closed',
            reason: 'Bukti tanda tangan belum diterima',
        });
        expect(screen.getByText(/ditutup tanpa pemberian akses\. Tiket ditutup$/)).toBeInTheDocument();
        expect(screen.queryByText(/Tiket ditutup otomatis/)).not.toBeInTheDocument();
        expect(screen.getByText('“Bukti tanda tangan belum diterima”')).toBeInTheDocument();
        unmount();

        const { unmount: unmountProposal } = renderCard({
            isRequester: false,
            request: { ...request, status: 'CANCELLED', administrativeClosureReason: 'Pemohon tidak melengkapi TTD' },
        });
        expect(screen.getAllByText('Ditutup tanpa pemberian akses').length).toBeGreaterThan(0);
        expect(screen.getByText('Alasan penutupan: Pemohon tidak melengkapi TTD')).toBeInTheDocument();
        unmountProposal();

        const { unmount: unmountSimple } = renderCard({
            event: { id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'SUBMITTED' },
            request: { ...request, approvalMode: 'PAPER_UPLOAD', status: 'CANCELLED', administrativeClosureReason: 'Bukti belum masuk' },
            isRequester: false,
        });
        expect(screen.getByText('Ditutup tanpa pemberian akses')).toBeInTheDocument();
        expect(screen.getByText('Alasan penutupan: Bukti belum masuk')).toBeInTheDocument();
        unmountSimple();

        renderCard({
            event: { id: 'ef-1', code: '#3F2A9C1B', formType: 'VPN', phase: 'SUBMITTED' },
            request: { ...request, approvalMode: 'PAPER_UPLOAD', status: 'REJECTED', rejectionReason: 'Tidak sesuai kebijakan' },
            isRequester: false,
        });
        expect(screen.getByText('Ditolak')).toBeInTheDocument();
        expect(screen.queryByText('Ditutup tanpa pemberian akses')).toBeNull();
    });
});

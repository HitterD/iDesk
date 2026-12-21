import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { SimpleEFormCard } from '../SimpleEFormCard';
import type { TicketEFormRequest } from '../eformFlow';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({
    PdfCanvasViewer: ({ data, label }: { data: ArrayBuffer | null; label: string }) => <div role="img" aria-label={label} data-bytes={data?.byteLength ?? 0} />,
}));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'it-1', fullName: 'RM Bagastyo' } }) }));
const flow = vi.hoisted(() => ({ view: undefined as unknown, mutateAsync: vi.fn() }));
vi.mock('../../request-flow/useRequestFlow', () => ({
    useRequestFlow: () => ({ data: flow.view }),
    useRequestFlowAction: () => ({ mutateAsync: flow.mutateAsync, isPending: false }),
    flowCalls: { documentNumber: (ticketId: string, value: string) => ({ ticketId, value }) },
}));
vi.mock('../../../hooks/useTicketViewport', () => ({ useIsNarrowInspector: () => false }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const save = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pdf/downloadFile', async (orig) => ({ ...(await orig<typeof import('@/lib/pdf/downloadFile')>()), saveResponse: save }));

const pdf = { id: 'f-1', storedName: 'x.pdf', fileName: '[17-Dec-26] Form Permintaan VPN.pdf', mimeType: 'application/pdf', sizeBytes: 611_000 };
const request = {
    id: 'ef-1', code: '#A3C3BF1E', formType: 'VPN', status: 'PENDING_ICT', documentNumber: 'F/ICT/04/0030',
    signedUploads: [{
        id: 'up-1', version: 1, status: 'PENDING_REVIEW', revisionReason: null, uploadedById: 'u-1', reviewedById: null,
        createdAt: '2026-12-17T09:33:00Z', files: [pdf],
    }],
} as unknown as TicketEFormRequest;

const renderCard = (req: TicketEFormRequest = request, isRequester = false) => render(
    <QueryClientProvider client={new QueryClient()}>
        <SimpleEFormCard ticketId="t-1" event={{ id: 'ev-1', code: '#A3C3BF1E', formType: 'VPN' }} createdAt="2026-12-17T07:55:00Z"
            request={req} isRequester={isRequester} actorName="Billy Emanoel" />
    </QueryClientProvider>,
);

describe('SimpleEFormCard signed form: view and download are two choices', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
        save.mockReset();
        flow.view = undefined;
        vi.mocked(api.get).mockResolvedValue({ data: new Blob(['%PDF-1.4 test']), headers: {} });
    });

    it('Lihat on the file opens the form inside the ticket and downloads nothing', async () => {
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: `Lihat ${pdf.fileName}` }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getAllByRole('heading', { name: 'Form ber-TTD v1' }).length).toBeGreaterThan(0);
        expect(await within(dialog).findByRole('img', { name: `Pratinjau ${pdf.fileName}` })).toHaveAttribute('data-bytes', '13');
        expect(api.get).toHaveBeenCalledWith('/request-flow/t-1/signed-form/up-1/files/f-1', { responseType: 'blob' });
        expect(save).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole('button', { name: /Unduh/ }));
        await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), pdf.fileName, 'application/pdf'));
    });

    it('Unduh on the file saves it without opening the viewer', async () => {
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: `Unduh ${pdf.fileName}` }));
        await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), pdf.fileName, 'application/pdf'));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('the file shows once: no second file bar duplicating the latest version', () => {
        renderCard();
        expect(screen.getAllByText(pdf.fileName)).toHaveLength(1);
        expect(screen.getByText('PDF · 597 KB')).toBeInTheDocument();
        expect(screen.getByText('Menunggu pemeriksaan ICT')).toBeInTheDocument();
    });

    it('older versions fold into a history, each still openable', async () => {
        const v2 = { ...request.signedUploads![0], id: 'up-2', version: 2, files: [{ ...pdf, id: 'f-9', fileName: 'Form-edited.pdf' }] };
        const v1 = { ...request.signedUploads![0], status: 'REVISION_REQUESTED', revisionReason: 'Nomor masih lama' };
        renderCard({ ...request, signedUploads: [v2, v1] } as TicketEFormRequest);
        expect(screen.queryByRole('button', { name: 'Lihat v1' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Riwayat versi · 1 sebelumnya/ }));
        expect(screen.getByText('Diminta revisi')).toBeInTheDocument();
        expect(screen.getByText('Alasan: Nomor masih lama')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Lihat v1' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getAllByRole('heading', { name: 'Form ber-TTD v1' }).length).toBeGreaterThan(0);
    });

    it('a rewritten number says so and the uploaded file stays downloadable', async () => {
        const stamped = { ...pdf, id: 'f-2', numberUpdate: { from: 'F/ICT/04/0029', to: 'F/ICT/04/0030', at: '2026-12-21T03:40:00Z' }, original: { id: 'f-1', sizeBytes: 611_000 } };
        renderCard({ ...request, signedUploads: [{ ...request.signedUploads![0], files: [stamped] }] } as TicketEFormRequest);
        expect(screen.getByText('F/ICT/04/0029')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Unduh file asli' }));
        await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), '[17-Dec-26] Form Permintaan VPN (asli).pdf', 'application/pdf'));
        expect(api.get).toHaveBeenCalledWith('/request-flow/t-1/signed-form/up-1/files/f-1', { responseType: 'blob' });
    });

    it('with the status bar above, the card does not repeat Form valid and Minta revisi', () => {
        flow.view = { phase: 'fulfill' };
        renderCard();
        expect(screen.queryByRole('button', { name: /Form valid/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Minta revisi/ })).toBeNull();
    });

    it('without the status bar, the card keeps the actions', () => {
        renderCard();
        expect(screen.getByRole('button', { name: /Form valid/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Minta revisi/ })).toBeInTheDocument();
    });

    it('before any upload, says who does what next', () => {
        renderCard({ ...request, status: 'AWAITING_SIGNED_UPLOAD', signedUploads: [] } as TicketEFormRequest, true);
        expect(screen.getByText('Belum ada form ber-TTD')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Upload form ber-TTD/ })).toBeInTheDocument();
    });

    it('Ubah nomor is a small button next to the number, for ICT only', () => {
        const { unmount } = renderCard();
        expect(screen.getByText('F/ICT/04/0030')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Ubah nomor dokumen' })).toHaveClass('tef-docno__edit');
        unmount();
        renderCard(request, true);
        expect(screen.queryByRole('button', { name: 'Ubah nomor dokumen' })).toBeNull();
    });

    it('a viewer that failed to load offers Coba lagi, which loads the form', async () => {
        vi.mocked(api.get).mockRejectedValueOnce(new Error('network'));
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: `Lihat ${pdf.fileName}` }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(await within(dialog).findByRole('button', { name: /Coba lagi/ }));
        expect(await within(dialog).findByRole('img', { name: `Pratinjau ${pdf.fileName}` })).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledTimes(2);
    });

    it('a file that cannot be drawn says so and still offers Unduh', async () => {
        const docx = { ...pdf, id: 'f-2', fileName: 'form.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
        const withDocx = { ...request, signedUploads: [{ ...request.signedUploads![0], files: [docx] }] } as TicketEFormRequest;
        render(
            <QueryClientProvider client={new QueryClient()}>
                <SimpleEFormCard ticketId="t-1" event={{ id: 'ev-1', code: '#A3C3BF1E', formType: 'VPN' }} createdAt="2026-12-17T07:55:00Z"
                    request={withDocx} isRequester={false} />
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Lihat form.docx' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText(/tidak bisa ditampilkan di sini/)).toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();
        expect(within(dialog).getByRole('button', { name: /Unduh/ })).toBeEnabled();
    });
});

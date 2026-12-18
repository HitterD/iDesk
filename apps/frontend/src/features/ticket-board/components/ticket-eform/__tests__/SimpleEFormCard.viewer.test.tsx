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
vi.mock('../../request-flow/useRequestFlow', () => ({
    useRequestFlow: () => ({ data: undefined }),
    useRequestFlowAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
    flowCalls: {},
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

const renderCard = () => render(
    <QueryClientProvider client={new QueryClient()}>
        <SimpleEFormCard ticketId="t-1" event={{ id: 'ev-1', code: '#A3C3BF1E', formType: 'VPN' }} createdAt="2026-12-17T07:55:00Z"
            request={request} isRequester={false} actorName="Billy Emanoel" />
    </QueryClientProvider>,
);

describe('SimpleEFormCard signed form: view and download are two choices', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
        save.mockReset();
        vi.mocked(api.get).mockResolvedValue({ data: new Blob(['%PDF-1.4 test']), headers: {} });
    });

    it('Lihat on the version row opens the form inside the ticket and downloads nothing', async () => {
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Lihat v1' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getAllByRole('heading', { name: 'Form ber-TTD v1' }).length).toBeGreaterThan(0);
        expect(await within(dialog).findByRole('img', { name: `Pratinjau ${pdf.fileName}` })).toHaveAttribute('data-bytes', '13');
        expect(api.get).toHaveBeenCalledWith('/request-flow/t-1/signed-form/up-1/files/f-1', { responseType: 'blob' });
        expect(save).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole('button', { name: /Unduh/ }));
        await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), pdf.fileName, 'application/pdf'));
    });

    it('Unduh on the version row saves the file without opening the viewer', async () => {
        renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Unduh v1' }));
        await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), pdf.fileName, 'application/pdf'));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('the file bar above the versions offers the same two choices', async () => {
        renderCard();
        expect(screen.getByRole('button', { name: `Unduh ${pdf.fileName}` })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: `Lihat ${pdf.fileName}` }));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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
        fireEvent.click(screen.getByRole('button', { name: 'Lihat v1' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText(/tidak bisa ditampilkan di sini/)).toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();
        expect(within(dialog).getByRole('button', { name: /Unduh/ })).toBeEnabled();
    });
});

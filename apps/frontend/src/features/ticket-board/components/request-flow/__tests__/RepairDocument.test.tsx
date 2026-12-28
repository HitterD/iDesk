import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { RequestFlowView } from '../flowTypes';
import { RequestFlowPanel } from '../RequestFlowPanel';

vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: ({ label }: { label: string }) => <div role="img" aria-label={label} /> }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'it-1', role: 'AGENT', fullName: 'Rina Contoh' } }) }));
vi.mock('@/features/settings/hooks/useSavedSignature', () => ({ useSavedSignature: () => ({ hasSignature: true, previewUrl: 'data:x', loading: false }) }));
vi.mock('../formPosition/readSignedForm', () => ({ readSignedForm: vi.fn(async () => ({ position: null, qr: 'T-1/v2' })) }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => vi.fn() }));

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const file = (id: string, fileName: string) => ({ id, fileName, mimeType: 'application/pdf', sizeBytes: 1 });
const uploads = [{ id: 'u1', version: 1, status: 'VALIDATED', revisionReason: null, uploadedById: 'p', uploadedByName: 'Budi', reviewedById: null, reviewedAt: null, createdAt: '2026-12-22T00:00:00Z', files: [file('f1', 'form ttd.pdf')] }];
const from = { kind: 'UPLOAD', version: 1, uploadId: 'u1', fileNames: ['form ttd.pdf'], receivedAt: '2026-12-22T00:00:00Z' };
const flow = (over: Partial<RequestFlowView> = {}, eform = {}): RequestFlowView => ({
    kind: 'EFORM', phase: 'done', phaseLabel: 'Selesai', route: 'MANAGER_GM', managerId: null, gmId: null, hardwareSource: null, returnedReason: null, rescheduleCount: 0,
    documentVersion: 4, viewerRoleInFlow: 'ICT', approvals: [],
    revisions: [
        { version: 1, kind: 'GEN', label: 'Dibuat', actorName: 'Budi', createdAt: '2026-12-21T00:00:00Z' },
        { version: 2, kind: 'FIN', label: 'Final lama', actorName: 'Bagas', createdAt: '2026-12-22T00:00:00Z' },
        { version: 3, kind: 'FIN', label: 'Form valid & akses diberikan — Bagas', actorName: 'Bagas', createdAt: '2026-12-23T00:00:00Z', signedForm: from, hasPdf: true },
        { version: 4, kind: 'FIN', label: 'Dokumen diperbaiki — Rina', actorName: 'Rina', createdAt: '2026-12-24T00:00:00Z', signedForm: from, hasPdf: true, correctionReason: 'IP salah ketik' },
    ],
    eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '2026-12-01', endDate: '2027-11-30', approvalMode: 'PAPER_UPLOAD', fields: {}, hasCredentials: true, requiresGm: true, canRepairDocument: true, signedUploads: uploads, ...eform },
    ...over,
}) as unknown as RequestFlowView;

function open(view: RequestFlowView) {
    vi.mocked(api.get).mockImplementation(async (url: string) => ({
        data: url.endsWith('/document.pdf') ? new Blob(['%PDF']) : url.endsWith('/credentials') ? { server: '203.0.113.24', username: 'budi.vpn', password: 'Fiktif#27', passwordKept: false }
            : url.includes('/files/') ? new ArrayBuffer(4) : url === `/request-flow/${TID}` ? view : [],
        headers: { 'content-type': 'application/pdf' },
    }));
    vi.mocked(api.post).mockImplementation(async (url: string) => {
        if (url.endsWith('/preview')) return { data: new ArrayBuffer(4), headers: { 'x-document-form': 'TWO_PAGE' } };
        if (url.includes('/signed-form?')) return { data: { ...uploads[0], id: 'u2', version: 2, files: [file('f2', 'pengganti.pdf')] } };
        return { data: url.endsWith('/repair') ? { version: 5 } : {} };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="T-1" slot="document" /></QueryClientProvider>);
}
const posted = () => vi.mocked(api.post).mock.calls.map(([url]) => String(url).replace(`/request-flow/${TID}/`, ''));

beforeEach(() => {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
});
afterEach(cleanup);

describe('the history of a final document', () => {
    it('names the version in use, why it was made, and folds what came before the final', async () => {
        open(flow());
        const history = within(await screen.findByRole('region', { name: 'Riwayat' }));
        expect(history.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
            expect.stringMatching(/^v4Final, dipakai.*Alasan: IP salah ketik/), expect.stringMatching(/^v3Final, sudah diganti/), expect.stringMatching(/^v2Final, sudah diganti/),
        ]);
        // v2 is from before the PDF was kept: nothing to open.
        expect(history.queryByRole('button', { name: 'Lihat v2' })).toBeNull();
        fireEvent.click(history.getByRole('button', { name: '1 versi sebelum final' }));
        expect(history.getByText('Dibuat')).toBeInTheDocument();
    });

    it('opens an earlier version, says it was replaced, and goes back', async () => {
        open(flow());
        fireEvent.click(await screen.findByRole('button', { name: 'Lihat v3' }));
        expect(screen.getByText('v3 sudah diganti v4')).toBeInTheDocument();
        await waitFor(() => expect(api.get).toHaveBeenCalledWith(`/request-flow/${TID}/document.pdf`, expect.objectContaining({ params: { v: 3 } })));
        expect(await screen.findByRole('img', { name: 'Pratinjau dokumen v3' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Kembali ke v4' }));
        expect(await screen.findByRole('img', { name: 'Pratinjau dokumen v4' })).toBeInTheDocument();
    });

    it('Synology NAS and Hardware keep the history they had', async () => {
        open(flow({}, { formType: 'SYNOLOGY_NAS', approvalMode: 'IN_APP', signedUploads: [], canRepairDocument: false }));
        expect(await screen.findByRole('region', { name: 'Riwayat versi' })).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Riwayat' })).toBeNull();
        cleanup();
        open(flow({ kind: 'HARDWARE', eform: undefined, hardware: { requestId: 'h', requestNumber: 'HR-1', division: '', recipients: [], items: [], schedule: null, assets: [] } }));
        expect(await screen.findByRole('region', { name: 'Riwayat versi' })).toBeInTheDocument();
    });
});

describe('"Perbaiki dokumen" from the Dokumen tab', () => {
    it('is there on a request moved from the old pages, whose only version the server calls final', async () => {
        open(flow({ documentVersion: 1, revisions: [{ version: 1, kind: 'FIN', label: 'Dibuat dari data lama', actorName: '', createdAt: '2026-11-22T00:00:00Z' }] }, { approvalMode: 'IN_APP', signedUploads: [], hasCredentials: false }));
        fireEvent.click(await screen.findByRole('button', { name: 'Perbaiki dokumen' }));
        const dialog = within(await screen.findByRole('dialog'));
        expect(dialog.getByText('Belum ada form di tiket ini.')).toBeInTheDocument();
        expect(dialog.getByRole('button', { name: 'Simpan v2' })).toBeDisabled();
    });

    it('is not there when the server says no', async () => {
        open(flow({ viewerRoleInFlow: 'REQUESTER' }, { canRepairDocument: false }));
        await screen.findByRole('region', { name: 'Riwayat' });
        expect(screen.queryByRole('button', { name: 'Perbaiki dokumen' })).toBeNull();
    });

    const start = async () => {
        open(flow());
        fireEvent.click(await screen.findByRole('button', { name: 'Perbaiki dokumen' }));
        const dialog = within(await screen.findByRole('dialog'));
        await waitFor(() => expect((dialog.getByLabelText('IP Server') as HTMLInputElement).value).toBe('203.0.113.24'));
        return dialog;
    };

    it('saves through its own endpoint with the version it replaces', async () => {
        const dialog = await start();
        fireEvent.change(dialog.getByLabelText('Alasan perbaikan'), { target: { value: 'IP Server salah' } });
        await waitFor(() => expect(dialog.getByRole('button', { name: 'Simpan v5' })).toBeEnabled(), { timeout: 3000 });
        fireEvent.click(dialog.getByRole('button', { name: 'Simpan v5' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/final-document/repair`, expect.objectContaining({ uploadId: 'u1', reason: 'IP Server salah', replacesVersion: 4 }));
        expect(posted().some((url) => url.includes('discard'))).toBe(false);
    });

    it('a form brought in and then not saved changes nothing; it stays in the list while the screen is open', async () => {
        const dialog = await start();
        fireEvent.change(dialog.getByLabelText('File dari komputer'), { target: { files: [new File(['x'], 'pengganti.pdf')] } });
        await waitFor(() => expect(posted()).toContain('signed-form?repair=true'));
        await waitFor(() => expect(dialog.getByText(/^Upload Rina Contoh/)).toBeInTheDocument());
        fireEvent.click(dialog.getAllByRole('button', { name: 'Ganti' })[0]);
        expect(dialog.getByRole('radio', { name: /pengganti\.pdf/ })).toBeChecked();
        fireEvent.click(dialog.getByRole('button', { name: 'Batal' }));
        expect(posted().some((url) => url.includes('discard') || url.includes('repair') && !url.includes('signed-form'))).toBe(false);
    });
});

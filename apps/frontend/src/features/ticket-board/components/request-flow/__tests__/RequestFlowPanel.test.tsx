import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { FlowPhase, RequestFlowView, ViewerRoleInFlow } from '../flowTypes';
import { RequestFlowPanel } from '../RequestFlowPanel';

vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({
    PdfCanvasViewer: ({ data, label }: { data: ArrayBuffer | null; label: string }) => <div role="img" aria-label={label} data-bytes={data?.byteLength ?? 0} />,
}));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'it-1', role: 'AGENT_OPERATIONAL_SUPPORT', fullName: 'RM Bagastyo' } }) }));
vi.mock('@/components/ui/SignaturePad', () => ({
    SignaturePad: ({ onSave }: { onSave: (dataUrl: string) => void }) => <button type="button" onClick={() => onSave('data:image/png;base64,AAAA')}>Simpan tanda tangan</button>,
}));
vi.mock('@/features/request-center/components/eform/ManagerSelector', () => ({
    ManagerSelector: ({ label, selectedId, onSelect }: { label?: string; selectedId?: string; onSelect?: (id: string) => void }) => (
        <button type="button" onClick={() => onSelect?.(`${label ?? 'user'}-picked`)}>
            {label ? `${label}: ${selectedId || 'belum dipilih'}` : 'pilih orang'}
        </button>
    ),
}));

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));

afterEach(cleanup);

const TID = '0b6d3c4e-1111-4222-8333-444455556677';

function view(phase: FlowPhase, role: ViewerRoleInFlow, over: Partial<RequestFlowView> = {}): RequestFlowView {
    return {
        kind: 'EFORM', phase, phaseLabel: '', route: 'MANAGER', managerId: 'm', gmId: null, hardwareSource: null, returnedReason: null,
        rescheduleCount: 0, documentVersion: 2, viewerRoleInFlow: role,
        revisions: [{ version: 2, kind: 'DIG', label: 'TTD', actorName: 'Leony', createdAt: '2026-11-22T01:00:00.000Z' }],
        eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '2026-11-01', endDate: '2026-12-31', fields: {}, hasCredentials: true, requiresGm: false },
        ...over,
    };
}

function renderPanel(flow: RequestFlowView) {
    vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.endsWith('/document.pdf') ? new Blob(['%PDF']) : url.startsWith('/request-flow/') ? flow : [] }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" /></QueryClientProvider>);
}

describe('RequestFlowPanel', () => {
    beforeEach(() => { vi.mocked(api.get).mockReset(); vi.mocked(api.post).mockReset(); vi.mocked(api.post).mockResolvedValue({ data: {} }); });

    it.each(['fulfill', 'confirm'] as const)('lets IT change the document number while the request is %s', async (phase) => {
        renderPanel(view(phase, 'ICT'));
        expect(await screen.findByRole('button', { name: 'Ubah nomor dokumen' })).toBeInTheDocument();
    });

    it.each(['done', 'rejected'] as const)('has no "Ubah nomor" once the request is %s: the server refuses it', async (phase) => {
        renderPanel(view(phase, 'ICT'));
        expect(await screen.findByText('Nomor dokumen')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ubah nomor dokumen' })).not.toBeInTheDocument();
    });

    it('shows the next-step bar and the progress of the request', async () => {
        renderPanel(view('review', 'ICT'));
        expect(await screen.findByRole('button', { name: 'Tinjau sekarang' })).toBeInTheDocument();
        expect(screen.getByText('Tahap 2 dari 4')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Detail' }));
        expect(screen.getByText(/Tahap 2\/4/)).toBeInTheDocument();
    });

    it('the primary button opens its dialog and sends the call to the right endpoint', async () => {
        renderPanel(view('review', 'ICT'));
        fireEvent.click(await screen.findByRole('button', { name: 'Tinjau sekarang' }));
        fireEvent.click(await screen.findByRole('radio', { name: /Tanpa persetujuan/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Langsung proses' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/review`, { route: 'NONE' }));
    });

    it('"Perpanjang akses" opens the e-form create page prefilled from this ticket', async () => {
        renderPanel(view('done', 'REQUESTER'));
        fireEvent.click(await screen.findByRole('button', { name: 'Perpanjang akses' }));
        expect(navigate).toHaveBeenCalledWith(`/client/create?type=eform&renewFrom=${TID}`);
        expect(api.post).not.toHaveBeenCalled();
    });

    it('a requester confirming sends OK straight away, with no dialog', async () => {
        renderPanel(view('confirm', 'REQUESTER'));
        fireEvent.click(await screen.findByRole('button', { name: 'Ya, berhasil' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/confirm`, { result: 'OK' }));
    });

    it('a request waiting for its requester also asks what is wrong first', async () => {
        renderPanel(view('confirm', 'REQUESTER'));
        fireEvent.click(await screen.findByRole('button', { name: 'Detail' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Akses belum berfungsi' }));
        fireEvent.change(await screen.findByLabelText('Apa yang terjadi?'), { target: { value: 'Tidak bisa login' } });
        fireEvent.click(screen.getByRole('button', { name: 'Kirim ke ICT' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/confirm`, { result: 'ISSUE', note: 'Tidak bisa login' }));
    });

    it('"Akses belum berfungsi" on a resolved e-form sends the note to ICT', async () => {
        renderPanel(view('done', 'REQUESTER', {
            kind: 'EFORM', hardware: undefined, resolved: { autoCloseAt: '2026-12-24T08:30:00.000Z' },
            eform: { formType: 'VPN', approvalMode: 'PAPER_UPLOAD', documentNumber: 'F/1', startDate: '2027-01-01', endDate: '2027-12-31', fields: {}, hasCredentials: true, requiresGm: true, signedUploads: [] },
        }));
        fireEvent.click(await screen.findByRole('button', { name: 'Akses belum berfungsi' }));
        const send = await screen.findByRole('button', { name: 'Kirim ke ICT' });
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Apa yang terjadi?'), { target: { value: 'Password salah' } });
        fireEvent.click(send);
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/confirm`, { result: 'ISSUE', note: 'Password salah' }));
    });

    it('IT reminding an approver sends it directly', async () => {
        renderPanel(view('appr_mgr', 'ICT', { kind: 'HARDWARE' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Ingatkan' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/remind`, {}));
    });

    it('shows "Dibuat oleh <pembuat> untuk <pemohon>" and the signed-form uploader when delegated', async () => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.startsWith('/request-flow/') ? view('fulfill', 'ICT', {
                createdBy: { id: 'it-1', fullName: 'Nadia Kusuma' },
                eform: {
                    formType: 'VPN', approvalMode: 'PAPER_UPLOAD', documentNumber: 'F/ICT/04/0031',
                    startDate: '2027-01-01', endDate: '2027-12-31', fields: {}, hasCredentials: false, requiresGm: true,
                    signedUploads: [{
                        id: 'u-1', version: 1, status: 'PENDING_REVIEW', revisionReason: null,
                        uploadedById: 'it-1', uploadedByName: 'Nadia Kusuma', reviewedById: null, reviewedAt: null,
                        createdAt: '2027-01-02T02:00:00.000Z',
                        files: [{ id: 'f-1', fileName: 'form-vpn.pdf', mimeType: 'application/pdf', sizeBytes: 1200 }],
                    }],
                },
            }) : [],
        }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <RequestFlowPanel ticketId={TID} ticketNumber="020127-SLS-0001" requesterId="req-1" requesterName="Rina Kirana" />
            </QueryClientProvider>,
        );
        expect(await screen.findByText(/Dibuat oleh Nadia Kusuma untuk Rina Kirana\./)).toBeInTheDocument();
        expect(screen.getByText(/Form ber-TTD diunggah oleh Nadia Kusuma\./)).toBeInTheDocument();
    });

    it('renders NasDraftReviewCard in the bar slot for a delegated Synology NAS draft and posts to nas-draft/submit', async () => {
        const draftView = view('draft', 'REQUESTER', {
            createdBy: { id: 'ops-1', fullName: 'Nadia Kusuma' },
            eform: {
                formType: 'SYNOLOGY_NAS', approvalMode: 'IN_APP', documentNumber: '',
                startDate: '2027-01-02', endDate: null,
                fields: { alasan: 'Akses folder produksi', synologyAccountStatus: 'NEW_ACCOUNT' },
                answers: { department: 'QC', division: 'QC', jobTitle: 'Staff QC', screenshots: [], selectedNasServers: ['SPJ'], nasSelections: [{ nasId: 'SPJ', nasName: 'SPJ', folderPath: '/Produksi', accessLevel: 'READ_ONLY' }] },
                hasCredentials: false, requiresGm: false,
            },
        });
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.startsWith('/request-flow/') ? draftView : [],
        }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <RequestFlowPanel ticketId={TID} ticketNumber="020127-QC-0010" requesterId="req-1" requesterName="Rina Kirana" slot="bar" />
            </QueryClientProvider>,
        );
        expect(await screen.findByRole('region', { name: 'Pemeriksaan draf Synology NAS' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox', { name: /menyetujui syarat penggunaan Synology NAS/i }));
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        fireEvent.click(screen.getByRole('button', { name: 'Tanda tangani & kirim' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${TID}/nas-draft/submit`, expect.objectContaining({
            termsAccepted: true,
            documentVersion: draftView.documentVersion,
            signatureData: 'data:image/png;base64,AAAA',
        }), { skipToast: true }));
    });

    it('leaves the tall draft card out of the bar above a tab that does not scroll with it', async () => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.startsWith('/request-flow/') ? view('draft', 'REQUESTER', { eform: { formType: 'SYNOLOGY_NAS', approvalMode: 'IN_APP', documentNumber: '', startDate: '2027-01-02', endDate: null, fields: {}, hasCredentials: false, requiresGm: false } }) : [],
        }));
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <RequestFlowPanel ticketId={TID} ticketNumber="020127-QC-0010" slot="bar" hideDraftCard />
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Periksa, TTD, dan kirim draf Synology NAS')).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Pemeriksaan draf Synology NAS' })).toBeNull();
    });

    it('the install report asks an asset code only for the units that arrived', async () => {
        const item = (id: string, name: string, deliveryStatus: string) => ({ id, name, quantity: 1, note: null, recipient: 'Leony', deliveryStatus, procurementDecision: null, vendor: null, actualCost: null, invoiceNumber: null, invoiceDate: null });
        const schedule = { id: 's-1', slots: [{ start: '2026-11-25T02:00:00Z', end: '2026-11-25T03:00:00Z' }], chosen: 0, technicianName: 'Yudi', status: 'IN_PROGRESS', resched: 0, note: null };
        renderPanel(view('install', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: {
            requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: ['Leony'], schedule, assets: [],
            items: [item('i-1', 'Laptop', 'ARRIVED'), item('i-2', 'Mouse', 'PENDING')],
        } }));
        fireEvent.click(await screen.findByRole('button', { name: 'Selesaikan pemasangan' }));
        expect(await screen.findByLabelText('Kode aset Laptop')).toBeInTheDocument();
        expect(screen.queryByLabelText('Kode aset Mouse')).not.toBeInTheDocument();
    });

    it('a redo after an issue asks a code only for units that have no asset yet', async () => {
        const item = (id: string, name: string) => ({ id, name, quantity: 1, note: null, recipient: 'Leony', catalogId: null, fields: {}, deliveryStatus: 'ARRIVED', procurementDecision: 'APPROVED', vendor: null, actualCost: null, invoiceNumber: null, invoiceDate: null });
        const schedule = { id: 's-2', slots: [{ start: '2026-11-25T02:00:00Z', end: '2026-11-25T03:00:00Z' }], chosen: 0, technicianName: 'Yudi', status: 'IN_PROGRESS', resched: 0, note: null, technicianId: 'it-1' };
        renderPanel(view('install', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: {
            requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: ['Leony'], schedule,
            items: [item('i-1', 'Laptop'), item('i-2', 'Mouse')], assets: [{ code: 'AST-0001', itemId: 'i-1' }],
        } }));
        fireEvent.click(await screen.findByRole('button', { name: 'Selesaikan pemasangan' }));
        expect(await screen.findByLabelText('Kode aset Mouse')).toBeInTheDocument();
        expect(screen.queryByLabelText('Kode aset Laptop')).not.toBeInTheDocument();
    });

    it('the purchase dialog lists only the units nobody decided yet (a migrated request may have some decided already)', async () => {
        const item = (id: string, name: string, procurementDecision: string | null) => ({ id, name, quantity: 1, note: null, recipient: '', catalogId: null, fields: {}, deliveryStatus: 'PENDING', procurementDecision, vendor: null, actualCost: null, invoiceNumber: null, invoiceDate: null });
        renderPanel(view('procure', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: {
            requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], schedule: null, assets: [],
            items: [item('i-1', 'Laptop', 'APPROVED'), item('i-2', 'Mouse', null)],
        } }));
        fireEvent.click(await screen.findByRole('button', { name: 'Catat pembelian' }));
        const groups = await screen.findAllByRole('group');
        expect(groups).toHaveLength(1);
        expect(groups[0]).toHaveAccessibleName(/Mouse/);
    });

    it('lets IT edit hardware from Review and returns to the review without advancing', async () => {
        renderPanel(view('review', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] } }));
        fireEvent.click(await screen.findByRole('button', { name: 'Tinjau sekarang' }));
        fireEvent.click(screen.getByRole('radio', { name: 'Stok IT' }));
        const review = screen.getByRole('dialog', { name: 'Tinjau permintaan' });
        fireEvent.click(within(review).getByRole('button', { name: 'Ubah isian permintaan' }));
        const editor = await screen.findByRole('dialog', { name: 'Mode Ubah · 221126-QC-0035' });
        fireEvent.click(within(editor).getByRole('button', { name: 'Batal' }));
        expect(await screen.findByRole('radio', { name: 'Stok IT' })).toHaveAttribute('aria-checked', 'true');
        expect(api.post).not.toHaveBeenCalled();
    });

    it('shows the items card for hardware and the access card for an e-form', async () => {
        renderPanel(view('review', 'ICT'));
        expect(await screen.findByRole('region', { name: 'Akses' })).toBeInTheDocument();
        cleanup();
        renderPanel(view('review', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] } }));
        expect(await screen.findByRole('region', { name: 'Barang' })).toBeInTheDocument();
    });
});

describe('RequestFlowPanel document', () => {
    beforeEach(() => { vi.mocked(api.get).mockReset(); Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:doc'), revokeObjectURL: vi.fn() }); });

    it('the Dokumen tab draws the latest PDF on a canvas viewer, without an iframe or a download first', async () => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.endsWith('/document.pdf') ? new Blob(['%PDF-1.4']) : view('appr_gm', 'ICT') }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { container } = render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="document" /></QueryClientProvider>);
        const viewer = await screen.findByRole('img', { name: 'Pratinjau dokumen v2' });
        expect(Number(viewer.getAttribute('data-bytes'))).toBeGreaterThan(0);
        expect(container.querySelector('iframe')).toBeNull();
        expect(api.get).toHaveBeenCalledWith(`/request-flow/${TID}/document.pdf`, { params: { v: 2 }, responseType: 'blob' });
    });

    it('Unduh saves the PDF as a download under the server file name (no new tab)', async () => {
        const headers = { 'content-disposition': 'attachment; filename="F-ICT-04_VPN_X_v2.pdf"; filename*=UTF-8\'\'F-ICT-04_VPN_X_v2.pdf' };
        vi.mocked(api.get).mockImplementation(async (url: string) => (url.endsWith('/document.pdf')
            ? { data: new Blob(['%PDF-1.4']), headers }
            : { data: view('appr_gm', 'ICT') }));
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const names: string[] = [];
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="document" /></QueryClientProvider>);
        fireEvent.click(await screen.findByRole('button', { name: /Unduh v2/ }));
        await waitFor(() => expect(names).toEqual(['F-ICT-04_VPN_X_v2.pdf']));
        expect(open).not.toHaveBeenCalled();
        open.mockRestore();
        click.mockRestore();
    });

    it('the rail shows the document as one compact row that opens the Dokumen tab', async () => {
        const onOpenDocument = vi.fn();
        vi.mocked(api.get).mockImplementation(async () => ({ data: view('review', 'ICT') }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="rail" onOpenDocument={onOpenDocument} /></QueryClientProvider>);
        const row = await screen.findByRole('button', { name: /Dokumen v2/ });
        expect(row).toHaveTextContent('TTD');
        fireEvent.click(row);
        expect(onOpenDocument).toHaveBeenCalled();
    });

    it('the document slot shows IctNoteCard below the document card when eform.ictNote exists, and omits it otherwise', async () => {
        const flowWithNote = view('done', 'REQUESTER', {
            eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '2026-11-01', endDate: '2026-12-31', fields: {}, hasCredentials: true, requiresGm: false, ictNote: 'DAFT-UJI\n10.99.0.10' },
        });
        vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.endsWith('/document.pdf') ? new Blob(['%PDF-1.4']) : flowWithNote }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { unmount } = render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="document" /></QueryClientProvider>);
        expect(await screen.findByTestId('ict-note-card')).toHaveTextContent('DAFT-UJI');
        unmount();

        const flowWithoutNote = view('done', 'APPROVER');
        vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.endsWith('/document.pdf') ? new Blob(['%PDF-1.4']) : flowWithoutNote }));
        const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client2}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="document" /></QueryClientProvider>);
        await screen.findByRole('region', { name: 'Riwayat versi' });
        expect(screen.queryByTestId('ict-note-card')).toBeNull();
    });

    it('the details slot arranges Akses and Dokumen in the left column and Progres plus sideSlot in the right column', async () => {
        vi.mocked(api.get).mockImplementation(async () => ({ data: view('done', 'REQUESTER') }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { container } = render(
            <QueryClientProvider client={client}>
                <RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot="details" sideSlot={<section aria-label="Info tiket uji">Info</section>} />
            </QueryClientProvider>,
        );
        await screen.findByRole('region', { name: 'Akses' });
        const cols = container.querySelectorAll('.req-details-grid > .req-details-col');
        expect(cols).toHaveLength(2);
        expect(Array.from(cols[0].children).map((el) => el.getAttribute('aria-label'))).toEqual(['Akses', 'Dokumen ringkas']);
        expect(Array.from(cols[1].children).map((el) => el.getAttribute('aria-label'))).toEqual(['Progres', 'Info tiket uji']);
    });
});

describe('RequestFlowPanel slots (mockup: next-step bar above the chat, cards in the right inspector)', () => {
    const renderSlot = (flow: RequestFlowView, slot: 'bar' | 'rail') => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.startsWith('/request-flow/') ? flow : [] }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" slot={slot} /></QueryClientProvider>);
    };
    beforeEach(() => { vi.mocked(api.get).mockReset(); });

    it('the bar slot shows only the next-step bar: no progress or document cards that would push the chat away', async () => {
        renderSlot(view('review', 'ICT'), 'bar');
        expect(await screen.findByRole('button', { name: 'Tinjau sekarang' })).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Progres' })).not.toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Akses' })).not.toBeInTheDocument();
    });

    it('opens the hardware editor from the inspector during IT review', async () => {
        renderSlot(view('review', 'ICT', { kind: 'HARDWARE', eform: undefined, hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] } }), 'rail');
        fireEvent.click(await screen.findByRole('button', { name: 'Ubah barang' }));
        expect(await screen.findByRole('dialog', { name: 'Ubah / ganti barang' })).toBeInTheDocument();
    });

    it('the rail slot shows the cards (progress, items or access, document) and no next-step bar', async () => {
        renderSlot(view('review', 'ICT'), 'rail');
        expect(await screen.findByRole('region', { name: 'Progres' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Akses' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Tinjau sekarang' })).not.toBeInTheDocument();
    });

    it('resets ReviewDialog manager lock and stale selection when approvals are reset after editing details', async () => {
        let current = view('review', 'ICT', {
            route: 'MANAGER_GM',
            managerId: 'm-dead',
            gmId: null,
            documentVersion: 2,
            approvals: [{ role: 'MANAGER', label: 'Atasan', name: 'Pak Nonaktif', signed: true, signedAt: '2026-11-22T01:00:00.000Z' }],
        });
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.startsWith('/request-flow/') ? current : [],
        }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><RequestFlowPanel ticketId={TID} ticketNumber="221126-QC-0035" /></QueryClientProvider>);

        fireEvent.click(await screen.findByRole('button', { name: 'Tinjau sekarang' }));
        expect(screen.getByText(/Atasan sudah menandatangani dan tetap dipertahankan/i)).toBeInTheDocument();

        const reviewDlg = screen.getByRole('dialog', { name: 'Tinjau permintaan' });
        fireEvent.click(within(reviewDlg).getByRole('button', { name: 'Ubah isian permintaan' }));
        const editor = await screen.findByRole('dialog', { name: 'Mode Ubah · 221126-QC-0035' });

        // Simulate backend approval reset (document bumped, manager signature voided & cleared)
        current = view('review', 'ICT', {
            route: 'MANAGER_GM',
            managerId: null,
            gmId: null,
            documentVersion: 3,
            approvals: [{ role: 'MANAGER', label: 'Atasan', name: 'Pak Nonaktif', signed: false, signedAt: null }],
        });
        await client.invalidateQueries({ queryKey: ['request-flow', TID] });
        fireEvent.click(within(editor).getByRole('button', { name: 'Batal' }));

        expect(await screen.findByRole('button', { name: 'Atasan: belum dipilih' })).toBeInTheDocument();
    });
});

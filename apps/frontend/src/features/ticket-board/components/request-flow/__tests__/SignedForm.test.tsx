import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { RequestFlowView, SignedUploadVersion } from '../flowTypes';
import { MessageAttachments } from '../../ticket-detail/MessageAttachments';
import { FinalDocumentCard, OtherSignedForms, SignedFormCard } from '../SignedFormCard';
import { SignedFormChat } from '../UseAsSignedForm';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ default: api, API_URL: '' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: ({ label }: { label: string }) => <div data-testid="pdf-preview">{label}</div> }));

const PATH = '/uploads/tickets/t-1/form.pdf';
const upload = (over: Partial<SignedUploadVersion> = {}): SignedUploadVersion => ({
    id: 'u1', version: 1, status: 'PENDING_REVIEW', revisionReason: null, uploadedById: 'p1', uploadedByName: 'Rangga', reviewedById: null, reviewedAt: null,
    createdAt: '2026-12-23T07:20:00Z', files: [{ id: 'f1', fileName: 'form ttd.pdf', mimeType: 'application/pdf', sizeBytes: 10 }], ...over,
});
const view = (uploads: SignedUploadVersion[], over: Partial<RequestFlowView> = {}, change = true): RequestFlowView => ({
    kind: 'EFORM', phase: 'upload', phaseLabel: '', route: 'MANAGER_GM', managerId: null, gmId: null, hardwareSource: null, returnedReason: null, rescheduleCount: 0,
    documentVersion: 1, revisions: [], viewerRoleInFlow: 'REQUESTER', ...over,
    eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '', endDate: null, approvalMode: 'PAPER_UPLOAD', fields: {}, hasCredentials: false, requiresGm: true, canChangeSignedForm: change, signedUploads: uploads },
});
let ticket = 0;
let ticketId = '';
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const card = (v: RequestFlowView) => wrap(<SignedFormCard view={v} ticketId={ticketId} onPrint={vi.fn()} />);
const pickInDialog = (...files: File[]) => fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files } });

beforeEach(() => {
    ticketId = `t-${ticket++}`;
    api.get.mockReset();
    api.post.mockReset();
    URL.createObjectURL = vi.fn(() => 'blob:sf-preview');
    URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('the card: the one place of the signed form', () => {
    it('empty: print and upload', () => {
        card(view([]));
        expect(screen.getByText('Belum ada form')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Cetak form' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    });

    it('in use: names the file and where it came from, and can be replaced', () => {
        card(view([upload({ files: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1, chat: { path: PATH, senderName: 'Wulan' } }] })]));
        expect(screen.getByText('Dipakai')).toBeInTheDocument();
        expect(screen.getByText(/^Chat Wulan · diunggah Rangga, 23 Des/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Ganti' })).toBeInTheDocument();
    });

    it('void after an edit: says why and asks for a new one', () => {
        card(view([upload({ status: 'STALE', revisionReason: 'Periode akses diubah' })]));
        expect(screen.getByRole('status')).toHaveTextContent('Periode akses diubah. Unduh/cetak dan upload form yang baru.');
        expect(screen.queryByText('Dipakai')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    });

    it('on an older request ICT can take a wrong file back; the one before it is in use again', async () => {
        api.post.mockResolvedValue({ data: {} });
        const inApp = (uploads: SignedUploadVersion[]) => { const v = view(uploads, { phase: 'appr_gm', viewerRoleInFlow: 'ICT' }); return { ...v, eform: { ...v.eform!, approvalMode: 'IN_APP' as const } }; };
        const { unmount } = card(inApp([upload()]));
        fireEvent.click(screen.getByRole('button', { name: 'Buang' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/request-flow/${ticketId}/signed-form/u1/discard`, {}, expect.anything()));
        unmount();
        card(inApp([upload({ id: 'u2', version: 2, status: 'DISCARDED' }), upload({ status: 'SUPERSEDED' })]));
        expect(screen.getByText('Dipakai')).toBeInTheDocument();
    });

    it('a printed and uploaded request has no "Buang": ICT asks for a revision there', () => {
        card(view([upload()], { viewerRoleInFlow: 'ICT', phase: 'fulfill' }));
        expect(screen.queryByRole('button', { name: 'Buang' })).not.toBeInTheDocument();
    });

    it('has no buttons for someone the server does not let change it', () => {
        card(view([upload()], {}, false));
        expect(screen.queryByRole('button', { name: 'Ganti' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Lihat form ttd.pdf' })).toBeInTheDocument();
    });

    it('Upload opens preview dialog before sending, stays open on error with file intact, and closes after retry succeeds', async () => {
        let fail: (reason: unknown) => void = () => undefined;
        api.post
            .mockReturnValueOnce(new Promise((_ok, no) => { fail = no; }))
            .mockResolvedValueOnce({ data: {} });
        card(view([], { signerRuleVersion: 'VPN_2027', signerPolicy: 'GM_ONLY' }));

        fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
        const dialog = await screen.findByRole('dialog', { name: 'Upload form ber-TTD' });
        expect(within(dialog).getAllByText(/teruskan ke GM\./i).length).toBeGreaterThanOrEqual(1);
        expect(within(dialog).queryByText(/Kadep atau Kadiv dan GM/i)).toBeNull();
        expect(api.post).not.toHaveBeenCalled();

        pickInDialog(new File(['%PDF-1.4'], 'scan.pdf', { type: 'application/pdf' }));
        expect(await within(dialog).findByTestId('pdf-preview')).toHaveTextContent('Pratinjau scan.pdf');
        expect(api.post).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole('button', { name: 'Kirim form ber-TTD' }));
        expect(api.post).toHaveBeenCalledWith(`/request-flow/${ticketId}/signed-form`, expect.any(FormData), expect.objectContaining({ skipToast: true }));
        await act(async () => { fail({ response: { data: { message: 'Jaringan terputus' } } }); });

        expect(screen.getByRole('dialog', { name: 'Upload form ber-TTD' })).toBeInTheDocument();
        expect(within(dialog).getByText('scan.pdf')).toBeInTheDocument();
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Jaringan terputus');

        fireEvent.click(within(dialog).getByRole('button', { name: 'Kirim form ber-TTD' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload form ber-TTD' })).not.toBeInTheDocument());
    });

    it('Ganti opens re-upload preview dialog before sending', async () => {
        card(view([upload()]));
        fireEvent.click(screen.getByRole('button', { name: 'Ganti' }));
        expect(await screen.findByRole('dialog', { name: 'Upload ulang form ber-TTD' })).toBeInTheDocument();
        expect(api.post).not.toHaveBeenCalled();
    });

    it('keeps dialog open with an error if another upload is already running instead of silently closing', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        api.post.mockReturnValueOnce(new Promise((ok) => { resolveFirst = ok; }));
        const v = view([]);
        api.get.mockResolvedValue({ data: v });
        card(v);

        // Open the dialog first, pick a file, then start another upload on the same ticket via the chat hook.
        const { unmount } = wrap(
            <SignedFormChat ticketId={ticketId} onOpenDocument={vi.fn()}>
                <MessageAttachments attachments={[PATH]} attachmentInfo={[{ path: PATH, name: 'form.pdf' }] as never} messageId="m1" onImageClick={vi.fn()} isRequester />
            </SignedFormChat>,
        );
        const chatBtn = await screen.findByRole('button', { name: 'Jadikan form.pdf form ber-TTD' });
        fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
        const dialog = await screen.findByRole('dialog', { name: 'Upload form ber-TTD' });
        pickInDialog(new File(['%PDF-1.4'], 'baru.pdf', { type: 'application/pdf' }));
        fireEvent.click(chatBtn);

        // Trying to send from the dialog while chat upload is still running must NOT close the dialog.
        fireEvent.click(within(dialog).getByRole('button', { name: 'Kirim form ber-TTD' }));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Upload lain masih berlangsung');
        expect(screen.getByRole('dialog', { name: 'Upload form ber-TTD' })).toBeInTheDocument();
        expect(api.post).toHaveBeenCalledTimes(1);

        await act(async () => { resolveFirst({ data: {} }); });
        unmount();
    });

    it('refuses other kinds of files, and more than three, before sending', async () => {
        card(view([]));
        fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
        const dialog = await screen.findByRole('dialog', { name: 'Upload form ber-TTD' });
        pickInDialog(new File(['x'], 'form.docx'));
        expect(within(dialog).getByRole('alert')).toHaveTextContent('tidak didukung');
        pickInDialog(...['a', 'b', 'c', 'd'].map((n) => new File(['x'], `${n}.pdf`)));
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Maksimal 3 file');
        expect(api.post).not.toHaveBeenCalled();
    });
});

describe('a chat attachment', () => {
    const chat = (v: RequestFlowView, props: { messageId?: string; name?: string } = { messageId: 'm1' }) => {
        api.get.mockResolvedValue({ data: v });
        return wrap(
            <SignedFormChat ticketId={ticketId} onOpenDocument={vi.fn()}>
                <MessageAttachments attachments={[PATH]} attachmentInfo={[{ path: PATH, name: props.name ?? 'form.pdf' }] as never} messageId={props.messageId} onImageClick={vi.fn()} isRequester />
            </SignedFormChat>,
        );
    };
    const USE = { name: 'Jadikan form.pdf form ber-TTD' };

    it('becomes the signed form with one click', async () => {
        api.post.mockResolvedValue({ data: {} });
        chat(view([]));
        fireEvent.click(await screen.findByRole('button', USE));
        await waitFor(() => expect(api.post).toHaveBeenCalled());
        const body = api.post.mock.calls[0][1] as FormData;
        expect([body.get('messageId'), body.get('attachmentPath'), body.get('files')]).toEqual(['m1', PATH, null]);
    });

    const taken = (status: SignedUploadVersion['status']) => upload({ status, files: [{ id: 'f1', fileName: 'form.pdf', mimeType: 'application/pdf', sizeBytes: 1, chat: { path: PATH, senderName: 'R' } }] });

    it('is marked while it is in use', async () => {
        chat(view([taken('PENDING_REVIEW')]));
        expect(await screen.findByText('Form ber-TTD')).toBeInTheDocument();
        expect(screen.queryByRole('button', USE)).not.toBeInTheDocument();
    });

    it('cannot come back once it is void', async () => {
        chat(view([taken('STALE')]));
        expect(await screen.findByText('Form lama, tidak berlaku')).toBeInTheDocument();
        expect(screen.queryByRole('button', USE)).not.toBeInTheDocument();
    });

    it('can be picked again after ICT took it back', async () => {
        chat(view([taken('DISCARDED')]));
        expect(await screen.findByRole('button', USE)).toBeInTheDocument();
    });

    it.each([
        ['an internal note', view([]), {}],
        ['a viewer who may not change the form', view([], {}, false), { messageId: 'm1' }],
        ['a hardware request', { ...view([]), kind: 'HARDWARE', eform: undefined } as RequestFlowView, { messageId: 'm1' }],
    ])('offers nothing for %s', async (_what, v, props) => {
        chat(v, props);
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByRole('button', USE)).not.toBeInTheDocument();
        expect(document.querySelector('.sf-chat')).toBeNull();
    });
});

describe('the Dokumen tab', () => {
    const newer = upload({ id: 'u2', version: 2, status: 'VALIDATED', files: [{ id: 'f2', fileName: 'baru.pdf', mimeType: 'application/pdf', sizeBytes: 1, chat: { path: PATH, senderName: 'Rangga' } }] });
    const older = upload({ status: 'SUPERSEDED' });
    const done = view([newer, older], {
        phase: 'done',
        revisions: [{ version: 3, kind: 'FIN', label: 'Final', actorName: 'Nadia', createdAt: '2026-12-23T08:30:00Z', signedForm: { kind: 'UPLOAD', version: 2, uploadId: 'u2', fileNames: ['baru.pdf'], receivedAt: '2026-12-23T07:20:00Z' } }],
    });

    it('names the form the final document was made from, and lists the rest', () => {
        wrap(<><FinalDocumentCard view={done} ticketId={ticketId} canPrint onDownload={vi.fn()} onPrint={vi.fn()} onViewScan={vi.fn()} /><OtherSignedForms view={done} ticketId={ticketId} onViewScan={vi.fn()} /></>);
        const final = within(screen.getByRole('region', { name: 'Dokumen final' }));
        expect(final.getByText('baru.pdf')).toBeInTheDocument();
        expect(final.getByText(/^Chat Rangga, /)).toBeInTheDocument();
        const rest = within(screen.getByRole('region', { name: 'Form ber-TTD lainnya' }));
        expect(rest.getAllByRole('button')).toHaveLength(1);
        expect(rest.getByText('form ttd.pdf')).toBeInTheDocument();
    });

    it('offers "Perbaiki dokumen" only when the panel passes it on', () => {
        const onRepair = vi.fn();
        const { unmount } = wrap(<FinalDocumentCard view={done} ticketId={ticketId} canPrint onDownload={vi.fn()} onPrint={vi.fn()} onViewScan={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Perbaiki dokumen' })).not.toBeInTheDocument();
        unmount();
        wrap(<FinalDocumentCard view={done} ticketId={ticketId} canPrint onDownload={vi.fn()} onPrint={vi.fn()} onViewScan={vi.fn()} onRepair={onRepair} />);
        fireEvent.click(screen.getByRole('button', { name: 'Perbaiki dokumen' }));
        expect(onRepair).toHaveBeenCalled();
    });
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignedFormResolveDialog } from '../SignedFormResolveDialog';
import { collectChatFormCandidates } from '../../signedFormSources';

vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: ({ label }: { label: string }) => <div data-testid="pdf">{label}</div> }));

afterEach(cleanup);

const messages = [
    { id: 'a', createdAt: '2026-12-21T09:00:00Z', sender: { id: 'req', fullName: 'Dewi' }, attachments: ['/uploads/a.pdf'], attachmentInfo: [{ path: '/uploads/a.pdf', name: 'lama.pdf', size: 1000, mime: 'application/pdf' }] },
    { id: 'b', createdAt: '2026-12-22T01:10:00Z', sender: { id: 'req', fullName: 'Dewi' }, attachments: ['/uploads/b.pdf'], attachmentInfo: [{ path: '/uploads/b.pdf', name: 'ttd.pdf', size: 1000, mime: 'application/pdf' }] },
    { id: 'c', createdAt: '2026-12-22T01:37:00Z', sender: { id: 'ict', fullName: 'Raka' }, attachments: ['/uploads/c.pdf', '/uploads/x.docx'] },
    { id: 'd', createdAt: '2026-12-22T02:00:00Z', isSystemMessage: true, attachments: ['/uploads/sys.pdf'] },
];
const approvals = [
    { role: 'MANAGER' as const, label: 'Atasan', name: 'Budi', signed: true },
    { role: 'GM' as const, label: 'GM', name: 'Maria', signed: false },
];

const saveButton = () => screen.getByRole('button', { name: /Simpan form ber-TTD/ }) as HTMLButtonElement;

function setup(qr: string | null) {
    const onSubmit = vi.fn(async () => undefined);
    const candidates = collectChatFormCandidates(messages, 'req');
    render(
        <SignedFormResolveDialog open onClose={() => undefined} ticketNumber="T-1" version={3} approvals={approvals}
            candidates={candidates} viewerName="Raka"
            loadCandidate={async (c) => new File(['%PDF'], c.name, { type: 'application/pdf' })} readQr={async () => qr} onSubmit={onSubmit} />,
    );
    return { onSubmit };
}

describe('collectChatFormCandidates', () => {
    it('lists PDFs and pictures newest first, marks the requester, skips system cards and other file types', () => {
        const list = collectChatFormCandidates(messages, 'req');
        expect(list.map((c) => c.name)).toEqual(['c.pdf', 'ttd.pdf', 'lama.pdf']);
        expect(list.map((c) => c.fromRequester)).toEqual([false, true, true]);
    });
});

describe('SignedFormResolveDialog', () => {
    it('preselects the requester\'s newest file, accepts a matching QR and records the open GM step as paper', async () => {
        const { onSubmit } = setup('T-1/v3');
        expect(await screen.findByText(/QR cocok: T-1 v3/)).toBeTruthy();
        expect(screen.getByRole('radio', { name: /ttd\.pdf/ }).getAttribute('aria-checked')).toBe('true');
        expect(screen.getByText(/Dicatat TTD kertas, diimpor oleh Raka/)).toBeTruthy();
        fireEvent.click(saveButton());
        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
        const payload = (onSubmit.mock.calls[0] as unknown[])[0] as { source: { from: string; candidate: { path: string } }; reason?: string };
        expect(payload.source.candidate.path).toBe('/uploads/b.pdf');
        expect(payload.reason).toBeUndefined();
    });

    it('never blocks on the QR: an older or unreadable QR is shown, with an optional note', async () => {
        const { onSubmit } = setup('T-1/v2');
        expect(await screen.findByText(/QR menunjuk dokumen v2, terbaru v3/)).toBeTruthy();
        expect(saveButton().disabled).toBe(false);
        fireEvent.change(screen.getByLabelText('Catatan impor'), { target: { value: 'GM tanda tangan di form v2' } });
        fireEvent.click(saveButton());
        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({ qr: 'T-1/v2', reason: 'GM tanda tangan di form v2' });
    });

    it('lets an Agent go on when no QR is found', async () => {
        setup(null);
        expect(await screen.findByText(/QR tidak terbaca/)).toBeTruthy();
        expect(saveButton().disabled).toBe(false);
    });
});

describe('preselection when the chat loads after the dialog is open', () => {
    const dialog = (list: ReturnType<typeof collectChatFormCandidates>) => (
        <SignedFormResolveDialog open onClose={() => undefined} ticketNumber="T-1" version={3} approvals={approvals}
            candidates={list} viewerName="Raka"
            loadCandidate={async (c) => new File(['%PDF'], c.name, { type: 'application/pdf' })} readQr={async () => 'T-1/v3'} onSubmit={async () => undefined} />
    );
    const checked = (name: RegExp) => screen.getByRole('radio', { name }).getAttribute('aria-checked');

    it('ticks the requester\'s newest file once the messages arrive, so the save button turns on', async () => {
        const { rerender } = render(dialog([]));
        rerender(dialog(collectChatFormCandidates(messages, 'req')));
        expect(await screen.findByText(/QR cocok/)).toBeTruthy();
        expect(checked(/ttd\.pdf/)).toBe('true');
        expect(saveButton().disabled).toBe(false);
    });

    it('keeps the file ICT picked when a newer one from the requester arrives', async () => {
        const { rerender } = render(dialog(collectChatFormCandidates(messages.slice(0, 1), 'req')));
        fireEvent.click(screen.getByRole('radio', { name: /lama\.pdf/ }));
        rerender(dialog(collectChatFormCandidates(messages, 'req')));
        await screen.findByText(/QR cocok/);
        expect(checked(/lama\.pdf/)).toBe('true');
        expect(checked(/ttd\.pdf/)).toBe('false');
    });
});

describe('paper-sign body', () => {
    it('sends the chat file by message and path, all steps', async () => {
        const { paperSignForm } = await import('../SignedFormResolveContainer');
        const candidate = collectChatFormCandidates(messages, 'req')[1];
        const payload = { source: { from: 'chat' as const, candidate }, qr: 'T-1/v3' };
        const form = paperSignForm(payload);
        expect(form.get('messageId')).toBe('b');
        expect(form.get('attachmentPath')).toBe('/uploads/b.pdf');
        expect(form.get('allSteps')).toBe('true');
        expect(form.get('file')).toBeNull();
    });
});

describe('canResolveFromFlow', () => {
    it('lets an E-Form waiting on a signature be resolved with the signed form, not a hardware request', async () => {
        const { canResolveFromFlow, headerResolveTooltip } = await import('../../requestFinalStep');
        expect(canResolveFromFlow('appr_gm', 'EFORM')).toBe(true);
        expect(canResolveFromFlow('appr_mgr')).toBe(true);
        expect(canResolveFromFlow('appr_gm', 'HARDWARE')).toBe(false);
        expect(canResolveFromFlow('review', 'EFORM')).toBe(false);
        expect(headerResolveTooltip('appr_gm', { kind: 'EFORM' })).toMatch(/form ber-TTD/);
        expect(headerResolveTooltip('appr_gm', { kind: 'HARDWARE' })).toMatch(/Belum bisa diselesaikan/);
    });
});

describe('DocumentPane scans', () => {
    it('shows "Lihat scan" on an imported version that has a scan and opens it', async () => {
        const { DocumentPane } = await import('../../DocumentPane');
        const onViewScan = vi.fn();
        render(
            <DocumentPane previewData={null} onDownload={() => undefined} onViewScan={onViewScan} revisions={[
                { version: 3, kind: 'DIG', label: 'TTD atasan', actorName: 'Budi', createdAt: '2026-12-21T01:52:00Z' },
                { version: 4, kind: 'IMP', label: 'TTD kertas GM', actorName: 'Raka', createdAt: '2026-12-22T06:40:00Z', hasScan: true },
            ]} />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Lihat form ber-TTD dokumen v4' }));
        expect(onViewScan).toHaveBeenCalledWith(4);
        expect(screen.getAllByRole('button', { name: /Lihat form ber-TTD/ })).toHaveLength(1);
    });
});

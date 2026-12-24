import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { RequestFlowView } from '../../flowTypes';
import { SignedFormResolveContainer } from '../SignedFormResolveContainer';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { fullName: 'Raka' } }) }));
vi.mock('@/features/ticket-board/hooks/useTickets', () => ({ useTicketMessages: () => ({ data: [] }) }));
vi.mock('@/features/settings/api/signature.api', () => ({ notifySavedSignatureChanged: () => undefined }));
vi.mock('../../qrReader', () => ({ readQrInBrowser: async () => null }));
vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: () => <div /> }));
vi.mock('@/components/ui/SignaturePicker', () => ({
    SignaturePicker: ({ onChange }: { onChange: (s: unknown) => void }) => (
        <button type="button" onClick={() => onChange({ useSavedSignature: true })}>Pakai TTD</button>
    ),
    toSignaturePayload: () => ({ useSavedSignature: true }),
}));

const view = {
    kind: 'EFORM', phase: 'appr_gm', documentVersion: 3,
    approvals: [{ role: 'MANAGER', label: 'Atasan', name: 'Budi', signed: false }, { role: 'GM', label: 'GM', name: 'Maria', signed: false }],
    eform: { formType: 'VPN', endDate: '2027-12-31' },
} as unknown as RequestFlowView;

async function fillBothSteps() {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SignedFormResolveContainer view={view} ticketId="t-1" ticketNumber="T-1" onClose={() => undefined} refresh={() => undefined} />
        </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Berkas form ber-TTD'), { target: { files: [new File(['%PDF'], 'ttd.pdf', { type: 'application/pdf' })] } });
    const next = screen.getByRole('button', { name: /Lanjut/ }) as HTMLButtonElement;
    await vi.waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    fireEvent.change(screen.getByLabelText('IP Server'), { target: { value: '203.0.113.24' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'dewi.vpn' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'contoh-sandi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pakai TTD' }));
}
const save = () => fireEvent.click(screen.getByRole('button', { name: /Simpan & Resolved/ }));
const posted = () => vi.mocked(api.post).mock.calls.map(([url]) => url);

beforeEach(() => { vi.mocked(api.get).mockReset(); vi.mocked(api.post).mockReset(); });
afterEach(cleanup);

describe('SignedFormResolveContainer', () => {
    it('names the version the server ended on, not the one after the import', async () => {
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockResolvedValue({ data: { documentVersion: 7 } });
        await fillBothSteps();
        save();
        expect(await screen.findByText('Dokumen v7 tersimpan dan tercatat di Aktivitas.')).toBeTruthy();
    });

    it('still reports success, without a number, when the version cannot be read', async () => {
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockRejectedValue(new Error('offline'));
        await fillBothSteps();
        save();
        expect(await screen.findByText('Dokumen tersimpan dan tercatat di Aktivitas.')).toBeTruthy();
    });

    it('after the form is in and the access step fails, no other form can be picked, and a retry does not import again', async () => {
        vi.mocked(api.post).mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockResolvedValue({ data: { documentVersion: 7 } });
        await fillBothSteps();
        save();
        expect(await screen.findByText(/sudah tersimpan di dokumen dan tidak bisa diganti/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Ganti' })).toBeNull();
        expect(screen.queryByRole('button', { name: /Kembali/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Tutup' })).toBeTruthy();
        save();
        expect(await screen.findByText(/Dokumen v7 tersimpan/)).toBeTruthy();
        expect(posted()).toEqual(['/request-flow/t-1/paper-sign', '/request-flow/t-1/fulfill', '/request-flow/t-1/fulfill']);
    });

    it('keeps "Ganti" when the form itself was refused: nothing is saved yet', async () => {
        vi.mocked(api.post).mockRejectedValue(new Error('boom'));
        await fillBothSteps();
        save();
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Ganti' })).toBeTruthy();
    });
});

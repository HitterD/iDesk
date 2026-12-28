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

const view = {
    kind: 'HARDWARE', phase: 'appr_gm', documentVersion: 3,
    approvals: [{ role: 'MANAGER', label: 'Atasan', name: 'Budi', signed: false }, { role: 'GM', label: 'GM', name: 'Maria', signed: false }],
} as unknown as RequestFlowView;

async function saveForm() {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SignedFormResolveContainer view={view} ticketId="t-1" ticketNumber="T-1" onClose={() => undefined} refresh={() => undefined} />
        </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Berkas form ber-TTD'), { target: { files: [new File(['%PDF'], 'ttd.pdf', { type: 'application/pdf' })] } });
    const button = screen.getByRole('button', { name: /Simpan form ber-TTD/ }) as HTMLButtonElement;
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
}

beforeEach(() => { vi.mocked(api.get).mockReset(); vi.mocked(api.post).mockReset(); });
afterEach(cleanup);

/** Hardware only: an e-form is finished with "Berikan akses". */
describe('SignedFormResolveContainer', () => {
    it('records every open signature from the form, nothing else, and names the version the server ended on', async () => {
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockResolvedValue({ data: { documentVersion: 5 } });
        await saveForm();
        expect(await screen.findByText('Dokumen v5 tersimpan dan tercatat di Aktivitas.')).toBeTruthy();
        expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual(['/request-flow/t-1/paper-sign']);
        expect((vi.mocked(api.post).mock.calls[0][1] as FormData).get('allSteps')).toBe('true');
    });

    it('still reports success, without a number, when the version cannot be read', async () => {
        vi.mocked(api.post).mockResolvedValue({ data: {} });
        vi.mocked(api.get).mockRejectedValue(new Error('offline'));
        await saveForm();
        expect(await screen.findByText('Dokumen tersimpan dan tercatat di Aktivitas.')).toBeTruthy();
    });

    it('a refused form keeps the dialog open so another one can be picked', async () => {
        vi.mocked(api.post).mockRejectedValue(new Error('boom'));
        await saveForm();
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('button', { name: /Simpan form ber-TTD/ })).toBeEnabled();
    });
});

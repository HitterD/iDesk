import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadSignedFormDialog } from '../UploadSignedFormDialog';

vi.mock('@/lib/pdf/PdfCanvasViewer', () => ({ PdfCanvasViewer: ({ label }: { label: string }) => <div data-testid="pdf-preview">{label}</div> }));

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-preview');
    URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
    cleanup();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
});

describe('UploadSignedFormDialog', () => {
    it('shows Kadep atau Kadiv dan GM for VPN_2027 tickets', () => {
        render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/Kadep atau Kadiv dan GM/i).length).toBeGreaterThanOrEqual(1);
    });

    it('shows legacy Atasan dan GM text (never Kadep/Kadiv) for legacy VPN tickets', () => {
        render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion={null} onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/Atasan dan GM/i).length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText(/Kadep|Kadiv/i)).toBeNull();
    });

    it('shows generic penandatangan text for non-VPN forms', () => {
        render(<UploadSignedFormDialog open formType="WEBSITE" signerRuleVersion={null} onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/penandatangan/i).length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText(/Kadep|Kadiv|Atasan dan GM/i)).toBeNull();
    });

    it('previews selected image file and revokes object URL on removal and unmount', async () => {
        const { unmount } = render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" onClose={vi.fn()} onSubmit={vi.fn()} />);
        const img = new File(['png'], 'scan.png', { type: 'image/png' });
        fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files: [img] } });
        expect(await screen.findByAltText('Pratinjau scan.png')).toBeInTheDocument();
        expect(URL.createObjectURL).toHaveBeenCalledWith(img);

        fireEvent.click(screen.getByRole('button', { name: 'Hapus scan.png' }));
        expect(screen.queryByAltText('Pratinjau scan.png')).toBeNull();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-preview');

        fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files: [img] } });
        expect(await screen.findByAltText('Pratinjau scan.png')).toBeInTheDocument();
        unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    });

    it('shows GM-only wording for VPN_2027 Manager/Kadep/Kadiv tickets', () => {
        render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" signerPolicy="GM_ONLY" onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/teruskan ke GM\./i).length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText(/Kadep atau Kadiv dan GM/i)).toBeNull();
    });

    it('shows optional wording for VPN_2027 GM+ tickets and standard wording when policy is STANDARD', () => {
        const { unmount } = render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" signerPolicy="OPTIONAL" onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/Tidak wajib/i).length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText(/Kadep atau Kadiv dan GM/i)).toBeNull();
        unmount();
        render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" signerPolicy="STANDARD" onClose={vi.fn()} onSubmit={vi.fn()} />);
        expect(screen.getAllByText(/Kadep atau Kadiv dan GM/i).length).toBeGreaterThanOrEqual(1);
    });

    it('stays open while sending, keeps file and shows error on failure, and closes after retry succeeds', async () => {
        let rejectFirst: (err: unknown) => void = () => undefined;
        let resolveSecond: () => void = () => undefined;
        const onSubmit = vi.fn()
            .mockImplementationOnce(() => new Promise((_ok, fail) => { rejectFirst = fail; }))
            .mockImplementationOnce(() => new Promise<void>((ok) => { resolveSecond = ok; }));
        const onClose = vi.fn();
        render(<UploadSignedFormDialog open formType="VPN" signerRuleVersion="VPN_2027" onClose={onClose} onSubmit={onSubmit} />);

        const img = new File(['png'], 'scan-retry.png', { type: 'image/png' });
        fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files: [img] } });
        expect(await screen.findByAltText('Pratinjau scan-retry.png')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Kirim form ber-TTD' }));
        expect(screen.getByRole('button', { name: 'Menyimpan…' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Batal' })).toBeDisabled();
        expect(onClose).not.toHaveBeenCalled();

        rejectFirst({ response: { data: { message: 'Koneksi jaringan gagal' } } });
        expect(await screen.findByRole('alert')).toHaveTextContent('Koneksi jaringan gagal');
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByText('scan-retry.png')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kirim form ber-TTD' })).toBeEnabled();

        fireEvent.click(screen.getByRole('button', { name: 'Kirim form ber-TTD' }));
        resolveSecond();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
});

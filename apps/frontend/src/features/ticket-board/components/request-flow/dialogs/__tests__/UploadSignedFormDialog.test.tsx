import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});

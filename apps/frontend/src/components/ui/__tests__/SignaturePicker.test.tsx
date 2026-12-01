import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignaturePicker } from '../SignaturePicker';

const savedState = vi.hoisted(() => ({
  hasSignature: false,
  previewUrl: null as string | null,
  loading: false,
}));

vi.mock('@/features/settings/hooks/useSavedSignature', () => ({
  useSavedSignature: () => savedState,
}));
vi.mock('@/stores/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'MANAGER', fullName: 'Hendra' } }),
}));
vi.mock('@/components/ui/SignaturePad', () => ({
  SignaturePad: ({ onSave, onClear }: { onSave: (v: string) => void; onClear?: () => void }) => (
    <div>
      <button type="button" onClick={() => onSave('data:image/png;base64,DRAWN_SIG')}>
        Kunci TTD
      </button>
      <button type="button" onClick={() => onClear?.()}>
        Bersihkan TTD
      </button>
    </div>
  ),
}));
vi.mock('@/lib/signatureCleanup', async (orig) => {
  const actual = await orig<typeof import('@/lib/signatureCleanup')>();
  return {
    ...actual,
    validateSignatureFile: vi.fn(async () => 'data:image/png;base64,RAW_FILE'),
    cleanupSignatureDataUrl: vi.fn(async () => ({
      originalDataUrl: 'data:image/png;base64,RAW_FILE',
      cleanedDataUrl: 'data:image/png;base64,CLEANED_UPLOAD',
      originalBytes: 42000,
      cleanedBytes: 12000,
      width: 320,
      height: 110,
      bgRemoved: true,
      cropped: true,
      resized: false,
    })),
  };
});

describe('SignaturePicker', () => {
  beforeEach(() => {
    savedState.hasSignature = false;
    savedState.previewUrl = null;
    savedState.loading = false;
  });

  afterEach(() => cleanup());

  it('defaults to draw without saved signature and checks save-for-next by default', () => {
    const onChange = vi.fn();
    render(<SignaturePicker signerName="Hendra" onChange={onChange} />);

    expect(screen.queryByRole('radio', { name: /TTD tersimpan/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Gambar tangan/ })).toHaveAttribute('aria-checked', 'true');
    const saveCheck = screen.getByRole('checkbox', { name: /Simpan TTD ini untuk berikutnya/ });
    expect(saveCheck).toBeChecked();

    fireEvent.click(screen.getByText('Kunci TTD'));
    expect(onChange).toHaveBeenLastCalledWith({
      signatureData: 'data:image/png;base64,DRAWN_SIG',
      useSavedSignature: false,
      signatureSource: 'draw',
      saveForNext: true,
    });

    fireEvent.click(saveCheck);
    expect(onChange).toHaveBeenLastCalledWith({
      signatureData: 'data:image/png;base64,DRAWN_SIG',
      useSavedSignature: false,
      signatureSource: 'draw',
      saveForNext: false,
    });
  });

  it('defaults to saved signature when available and keeps saved signature unchanged on one-off draw/upload', async () => {
    savedState.hasSignature = true;
    savedState.previewUrl = 'data:image/png;base64,SAVED_SIG';
    const onChange = vi.fn();
    render(<SignaturePicker signerName="Hendra" submitActionLabel="Setujui & tanda tangani" onChange={onChange} />);

    expect(screen.getByRole('radio', { name: /TTD tersimpan/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByAltText('TTD tersimpan')).toHaveAttribute('src', 'data:image/png;base64,SAVED_SIG');
    expect(onChange).toHaveBeenLastCalledWith({
      signatureData: 'data:image/png;base64,SAVED_SIG',
      useSavedSignature: true,
      signatureSource: 'saved',
      saveForNext: false,
    });

    fireEvent.click(screen.getByRole('radio', { name: /Unggah gambar/ }));
    expect(screen.getByText(/Dipakai untuk kali ini saja\. TTD tersimpan Anda tidak berubah\./)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Simpan TTD ini untuk berikutnya/ })).not.toBeInTheDocument();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'ttd.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    await screen.findByText(/Latar putih → transparan/);
    expect(screen.getByText('Pilih ulang')).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      signatureData: 'data:image/png;base64,CLEANED_UPLOAD',
      useSavedSignature: false,
      signatureSource: 'upload',
      saveForNext: false,
    });
  });
});

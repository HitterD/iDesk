import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MySignatureSettings } from '../MySignatureSettings';

const hookState = vi.hoisted(() => ({
  meta: { hasSignature: false, updatedAt: null as string | null, sizeBytes: null as number | null, width: null as number | null, height: null as number | null },
  hasSignature: false,
  previewUrl: null as string | null,
  loading: false,
  reload: vi.fn(),
}));

const apiMock = vi.hoisted(() => ({
  saveMySignature: vi.fn(async () => ({ hasSignature: true })),
  deleteMySignature: vi.fn(async () => ({ deleted: true })),
}));

vi.mock('../../hooks/useSavedSignature', () => ({ useSavedSignature: () => hookState }));
vi.mock('../../api/signature.api', () => apiMock);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/signatureCleanup', async (orig) => {
  const actual = await orig<typeof import('@/lib/signatureCleanup')>();
  return {
    ...actual,
    validateSignatureFile: vi.fn(async () => 'data:image/png;base64,RAW_DATA'),
    cleanupSignatureDataUrl: vi.fn(async () => ({
      originalDataUrl: 'data:image/png;base64,RAW_DATA',
      cleanedDataUrl: 'data:image/png;base64,CLEAN_DATA',
      originalBytes: 50000,
      cleanedBytes: 14000,
      width: 400,
      height: 150,
      bgRemoved: true,
      cropped: true,
      resized: false,
    })),
  };
});

describe('MySignatureSettings', () => {
  beforeEach(() => {
    hookState.hasSignature = false;
    hookState.previewUrl = null;
    hookState.meta = { hasSignature: false, updatedAt: null, sizeBytes: null, width: null, height: null };
    vi.clearAllMocks();
  });

  afterEach(() => cleanup());

  it('shows upload cleanup preview and allows saving cleaned or original signature with permanent note', async () => {
    render(<MySignatureSettings />);
    expect(screen.getByRole('heading', { name: 'Tanda tangan' })).toBeInTheDocument();
    expect(screen.getByText(/Dokumen yang sudah ditandatangani tidak berubah/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Unggah' }));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'ttd.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await screen.findByText(/Latar putih → transparan/);
    expect(screen.getByAltText('Sebelum dirapikan')).toBeInTheDocument();
    expect(screen.getByAltText('Sesudah dirapikan')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Simpan tanda tangan/ }));
    await waitFor(() =>
      expect(apiMock.saveMySignature).toHaveBeenCalledWith({
        dataUrl: 'data:image/png;base64,CLEAN_DATA',
        keepOriginal: true,
      }),
    );
  });

  it('renders saved signature card with Ganti and confirmed Hapus actions', async () => {
    hookState.hasSignature = true;
    hookState.previewUrl = 'data:image/png;base64,SAVED';
    hookState.meta = { hasSignature: true, updatedAt: '2026-12-01T08:00:00Z', sizeBytes: 18432, width: 420, height: 150 };

    render(<MySignatureSettings />);
    expect(screen.getByAltText('Tanda tangan tersimpan')).toHaveAttribute('src', 'data:image/png;base64,SAVED');
    expect(screen.getByText(/420×150 px/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ganti/ }));
    expect(screen.getByRole('heading', { name: 'Ganti tanda tangan' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Batal ganti' }));

    fireEvent.click(screen.getByRole('button', { name: /Hapus/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ya, hapus/ }));
    await waitFor(() => expect(apiMock.deleteMySignature).toHaveBeenCalledTimes(1));
  });
});

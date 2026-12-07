import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FulfillDialog } from '../FulfillDialog';

vi.mock('@/components/ui/SignaturePad', () => ({
  SignaturePad: ({ onSave }: { onSave: (v: string) => void }) => (
    <button type="button" onClick={() => onSave('data:image/png;base64,ICT_SIG')}>
      Simpan tanda tangan
    </button>
  ),
}));
vi.mock('@/features/settings/hooks/useSavedSignature', () => ({
  useSavedSignature: () => ({ hasSignature: false, previewUrl: null }),
}));

afterEach(cleanup);

describe('FulfillDialog', () => {
  it('requires signature from SignaturePicker before submitting fulfillment payload', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(<FulfillDialog open onClose={vi.fn()} signerName="Bagastyo" formType="VPN" onSubmit={onSubmit} />);

    const send = screen.getByRole('button', { name: 'Berikan akses' });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByText('Simpan tanda tangan'));
    expect(send).toBeEnabled();
    fireEvent.click(send);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        mode: 'CREDENTIALS',
        username: 'leony.r',
        password: 'Pass123!',
        signatureData: 'data:image/png;base64,ICT_SIG',
        signatureSource: 'draw',
        saveForNext: true,
      }),
    );
  });

  it('PAPER_UPLOAD Form valid prefills accessExpiresAt from endDate and submits without signature', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <FulfillDialog
        open
        onClose={vi.fn()}
        signerName="Bagastyo"
        formType="VPN"
        endDate="2027-02-28"
        approvalMode="PAPER_UPLOAD"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getAllByText('Form valid: berikan akses').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Akses berakhir pada')).toHaveValue('2027-02-28');
    expect(screen.queryByText('Simpan tanda tangan')).toBeNull();

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    fireEvent.change(screen.getByLabelText('Akses berakhir pada'), { target: { value: '2027-03-31' } });
    const btn = screen.getByRole('button', { name: 'Form valid & berikan akses' });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        mode: 'CREDENTIALS',
        username: 'leony.r',
        password: 'Pass123!',
        accessExpiresAt: '2027-03-31',
      }),
    );
  });

  it('withoutRequester mode requires note even for CREDENTIALS and allows submitting without signature', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <FulfillDialog
        open
        withoutRequester
        onClose={vi.fn()}
        signerName="Bagastyo"
        formType="VPN"
        endDate="2027-02-28"
        approvalMode="PAPER_UPLOAD"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Selesaikan tanpa respons pemohon' })).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Selesaikan tanpa respons' });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    expect(btn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Catatan'), { target: { value: 'ab' } });
    expect(btn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Catatan'), { target: { value: 'Pemohon tidak mengunggah form, akses diaktifkan sementara.' } });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        mode: 'CREDENTIALS',
        username: 'leony.r',
        password: 'Pass123!',
        accessExpiresAt: '2027-02-28',
        withoutRequester: true,
        note: 'Pemohon tidak mengunggah form, akses diaktifkan sementara.',
      }),
    );
  });
});

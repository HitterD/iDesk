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
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayButton, pickDate } from '@/test/pickDate';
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

// The calendar offers no past day: the dates below must stay ahead of "today".
beforeEach(() => { vi.setSystemTime(new Date('2026-12-30T09:00:00+07:00')); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('FulfillDialog', () => {
  it('requires signature from SignaturePicker before submitting fulfillment payload', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(<FulfillDialog open onClose={vi.fn()} signerName="Bagastyo" formType="VPN" endDate="2027-02-28" onSubmit={onSubmit} />);

    const send = screen.getByRole('button', { name: 'Berikan akses' });
    expect(screen.getByRole('status')).toHaveTextContent('Isi IP Server');
    fireEvent.change(screen.getByLabelText('IP Server'), { target: { value: ' 203.0.113.24 ' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByText('Simpan tanda tangan'));
    expect(send).toBeEnabled();
    fireEvent.click(send);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        mode: 'CREDENTIALS',
        server: '203.0.113.24',
        username: 'leony.r',
        password: 'Pass123!',
        accessExpiresAt: '2027-02-28',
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
    expect(screen.getByRole('button', { name: /^Akses berakhir pada,/ })).toHaveAccessibleName('Akses berakhir pada, 28/02/2027');
    expect(screen.queryByText('Simpan tanda tangan')).toBeNull();

    fireEvent.change(screen.getByLabelText('IP Server'), { target: { value: '203.0.113.24' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    pickDate('Akses berakhir pada', '2027-03-31');
    const btn = screen.getByRole('button', { name: 'Form valid & berikan akses' });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        mode: 'CREDENTIALS',
        server: '203.0.113.24',
        username: 'leony.r',
        password: 'Pass123!',
        accessExpiresAt: '2027-03-31',
      }),
    );
  });

  it('"Password lama tetap berlaku" replaces the password and sends none, even one typed before', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(<FulfillDialog open onClose={vi.fn()} signerName="Bagastyo" formType="VPN" endDate="2027-02-28" approvalMode="PAPER_UPLOAD" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('IP Server'), { target: { value: '203.0.113.24' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass123!' } });
    fireEvent.click(screen.getByLabelText('Password lama tetap berlaku'));
    expect(screen.getByLabelText('Password')).toBeDisabled();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Form valid & berikan akses' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
      mode: 'CREDENTIALS', server: '203.0.113.24', username: 'leony.r', passwordKept: true, accessExpiresAt: '2027-02-28',
    }));
  });

  it('only a VPN loses "Tanpa kredensial" and gets the old-password choice', () => {
    const { unmount } = render(<FulfillDialog open onClose={vi.fn()} signerName="B" formType="VPN" onSubmit={vi.fn()} />);
    expect(screen.queryByRole('radio', { name: 'Tanpa kredensial' })).toBeNull();
    unmount();
    render(<FulfillDialog open onClose={vi.fn()} signerName="B" formType="NETWORK" onSubmit={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Tanpa kredensial' })).toBeInTheDocument();
    expect(screen.getByLabelText('Server')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password lama tetap berlaku')).toBeNull();
  });

  it('a VPN end date can be neither past nor more than 12 months after the start', () => {
    render(<FulfillDialog open onClose={vi.fn()} signerName="B" formType="VPN" startDate="2026-12-01" endDate="2027-02-28" onSubmit={vi.fn()} />);
    expect(dayButton('Akses berakhir pada', '2026-12-29')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Akses berakhir pada,/ }));
    expect(dayButton('Akses berakhir pada', '2027-12-02')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /^Akses berakhir pada,/ }));
    expect(dayButton('Akses berakhir pada', '2027-12-03')).toBeDisabled();
  });

  it('without a requested end, a picked date can be taken out again for a kind that may be permanent', () => {
    render(<FulfillDialog open onClose={vi.fn()} signerName="B" formType="WEBSITE" endDate={null} onSubmit={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Akses berakhir pada, Tanpa tanggal akhir' })).toBeInTheDocument();
    pickDate('Akses berakhir pada', '2027-03-31');
    fireEvent.click(screen.getByRole('button', { name: 'Tanpa tanggal akhir' }));
    expect(screen.getByRole('button', { name: 'Akses berakhir pada, Tanpa tanggal akhir' })).toBeInTheDocument();
  });

  it('administrative closure requires a reason and never submits access data', async () => {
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

    expect(screen.getByRole('dialog', { name: 'Ditutup tanpa pemberian akses' })).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Tutup tanpa pemberian akses' });
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Akses berakhir pada,/ })).not.toBeInTheDocument();
    expect(btn).toBeDisabled();

    expect(screen.getByText(/Alasan penutupan \* \(minimal 10 karakter\)/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Alasan penutupan'), { target: { value: '123456789' } });
    expect(btn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Alasan penutupan'), { target: { value: 'Bukti tanda tangan belum diterima.' } });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
      mode: 'NO_CREDENTIALS', withoutRequester: true, note: 'Bukti tanda tangan belum diterima.',
    }));
  });
});

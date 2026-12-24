import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArrivalDialog } from '../ArrivalDialog';
import { CredentialDialog } from '../CredentialDialog';
import { DocNumberDialog } from '../DocNumberDialog';
import { accessMissing } from '../accessData';
import { FulfillDialog } from '../FulfillDialog';
import { ProcurementDialog, procureLines } from '../ProcurementDialog';

vi.mock('@/components/ui/SignaturePad', () => ({
    SignaturePad: ({ onSave }: { onSave: (dataUrl: string) => void }) => (
        <button type="button" onClick={() => onSave('data:image/png;base64,AAAA')}>Simpan tanda tangan</button>
    ),
}));
vi.mock('@/features/settings/hooks/useSavedSignature', () => ({
    useSavedSignature: () => ({ hasSignature: false, previewUrl: null }),
}));

afterEach(cleanup);

const items = [
    { id: 'i-1', name: 'Laptop', recipient: 'Leony', deliveryStatus: 'PENDING', procurementDecision: null },
    { id: 'i-2', name: 'Monitor', recipient: 'Budi', deliveryStatus: 'PENDING', procurementDecision: null },
];

describe('procureLines', () => {
    it('groups units decided the same way into one line, and drops the cancelled ones without vendor data', () => {
        const lines = procureLines([
            { id: 'a', decision: 'APPROVED', vendor: 'Dell', unitCost: '15000000', invoiceNumber: '', invoiceDate: '' },
            { id: 'b', decision: 'APPROVED', vendor: 'Dell', unitCost: '15000000', invoiceNumber: '', invoiceDate: '' },
            { id: 'c', decision: 'REJECTED', vendor: 'ignored', unitCost: '1', invoiceNumber: '', invoiceDate: '' },
        ]);
        expect(lines).toEqual([
            { itemIds: ['a', 'b'], decision: 'APPROVED', vendor: 'Dell', unitCost: 15000000 },
            { itemIds: ['c'], decision: 'REJECTED' },
        ]);
    });
});

describe('ProcurementDialog', () => {
    it('every unit is Beli or Batal, a bought one needs a vendor and a price', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<ProcurementDialog open onClose={vi.fn()} items={items} onSubmit={onSubmit} />);
        const send = screen.getByRole('button', { name: 'Simpan keputusan' });
        expect(send).toBeDisabled();
        const rows = screen.getAllByRole('group');
        fireEvent.click(within(rows[0]).getByRole('radio', { name: 'Beli' }));
        fireEvent.change(within(rows[0]).getByLabelText('Vendor'), { target: { value: 'Dell' } });
        fireEvent.change(within(rows[0]).getByLabelText('Harga satuan'), { target: { value: '15000000' } });
        fireEvent.click(within(rows[1]).getByRole('radio', { name: 'Batal' }));
        expect(send).toBeEnabled();
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ lines: [
            { itemIds: ['i-1'], decision: 'APPROVED', vendor: 'Dell', unitCost: 15000000 },
            { itemIds: ['i-2'], decision: 'REJECTED' },
        ] }));
    });
});

describe('ProcurementDialog: cancelling every unit', () => {
    it('asks for a reason of 5+ characters (the backend refuses otherwise) and sends it as the note', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<ProcurementDialog open onClose={vi.fn()} items={items} onSubmit={onSubmit} />);
        const send = screen.getByRole('button', { name: 'Simpan keputusan' });
        expect(screen.queryByLabelText('Alasan pembatalan')).not.toBeInTheDocument();
        screen.getAllByRole('group').forEach((row) => fireEvent.click(within(row).getByRole('radio', { name: 'Batal' })));
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Alasan pembatalan'), { target: { value: 'ok' } });
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Alasan pembatalan'), { target: { value: 'Vendor tidak menyediakan' } });
        expect(send).toBeEnabled();
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
            lines: [{ itemIds: ['i-1', 'i-2'], decision: 'REJECTED' }], note: 'Vendor tidak menyediakan',
        }));
    });
});

describe('ArrivalDialog', () => {
    it('lists only the bought units still on the way and sends the ticked ones', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<ArrivalDialog open onClose={vi.fn()} items={[
            { ...items[0], procurementDecision: 'APPROVED' }, { ...items[1], procurementDecision: 'REJECTED' },
            { id: 'i-3', name: 'Mouse', recipient: '', deliveryStatus: 'ARRIVED', procurementDecision: 'APPROVED' },
        ]} onSubmit={onSubmit} />);
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        const send = screen.getByRole('button', { name: 'Barang sudah tiba' });
        expect(send).toBeEnabled(); // everything still on the way is ticked at first
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ itemIds: ['i-1'] }));
    });
});

describe('accessMissing', () => {
    const data = { mode: 'CREDENTIALS' as const, server: '203.0.113.24', username: 'a', password: 'b', passwordKept: false };
    const none = { ...data, mode: 'NO_CREDENTIALS' as const };

    it('a VPN needs IP Server, Username, Password (or the old one) and an end date', () => {
        expect(accessMissing('VPN', data, '', '2027-12-31')).toBeNull();
        expect(accessMissing('VPN', { ...data, server: ' ' }, '', '2027-12-31')).toMatch(/IP Server/);
        expect(accessMissing('VPN', { ...data, username: ' ' }, '', '2027-12-31')).toMatch(/Username/);
        expect(accessMissing('VPN', { ...data, password: '' }, '', '2027-12-31')).toMatch(/Password/);
        expect(accessMissing('VPN', { ...data, password: '', passwordKept: true }, '', '2027-12-31')).toBeNull();
        expect(accessMissing('VPN', data, '', '')).toMatch(/tanggal/);
    });

    it('other kinds need a username and a password, or a note of 10+ characters without credentials', () => {
        expect(accessMissing('NETWORK', { ...data, server: '' }, '', '')).toBeNull();
        expect(accessMissing('NETWORK', { ...data, password: '' }, '', '')).toMatch(/Password/);
        expect(accessMissing('SYNOLOGY_NAS', none, '123456789', '')).toMatch(/catatan/);
        expect(accessMissing('SYNOLOGY_NAS', none, 'Folder ditambahkan', '')).toBeNull();
    });
});

describe('FulfillDialog', () => {
    it('sends credentials with IT\'s signature', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<FulfillDialog open onClose={vi.fn()} signerName="Yudi" formType="VPN" endDate="2027-02-28" onSubmit={onSubmit} />);
        fireEvent.change(screen.getByLabelText('IP Server'), { target: { value: '203.0.113.24' } });
        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'leony.r' } });
        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'S3cret!x' } });
        const send = screen.getByRole('button', { name: 'Berikan akses' });
        expect(send).toBeDisabled();
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
            mode: 'CREDENTIALS', username: 'leony.r', password: 'S3cret!x', signatureData: 'data:image/png;base64,AAAA',
        })));
    });

    it('a NAS access defaults to "no credentials" and asks for a note', () => {
        render(<FulfillDialog open onClose={vi.fn()} signerName="Yudi" formType="SYNOLOGY_NAS" onSubmit={vi.fn()} />);
        expect(screen.queryByLabelText('Password')).toBeNull();
        expect(screen.getByLabelText(/Catatan/)).toBeInTheDocument();
    });
});

describe('CredentialDialog', () => {
    it('hides the password until the eye is pressed and copies on request', async () => {
        const writeText = vi.fn(async () => undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        render(<CredentialDialog open onClose={vi.fn()} credentials={{ username: 'leony.r', password: 'S3cret!x', server: 'vpn.example.com', note: 'Ganti password' }} />);
        expect(screen.queryByText('S3cret!x')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Tampilkan password' }));
        expect(screen.getByText('S3cret!x')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Salin password' }));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith('S3cret!x'));
    });
});

describe('CredentialDialog with the old password', () => {
    it('still reveals and copies it when iDesk has it stored', () => {
        render(<CredentialDialog open onClose={vi.fn()} credentials={{ username: 'leony.r', password: 'S3cret!x', passwordKept: true }} />);
        expect(screen.getByText('Password lama tetap berlaku')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Tampilkan password' }));
        expect(screen.getByText('S3cret!x')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Salin password' })).toBeInTheDocument();
    });

    it('says the old password stays valid, with nothing to reveal or copy', () => {
        render(<CredentialDialog open onClose={vi.fn()} serverLabel="IP Server" credentials={{ username: 'leony.r', password: '', passwordKept: true, server: '203.0.113.24' }} />);
        expect(screen.getByText('Password lama tetap berlaku')).toBeInTheDocument();
        expect(screen.getByText('IP Server')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Tampilkan password' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Salin password' })).toBeNull();
    });
});

describe('DocNumberDialog', () => {
    it('sends the new number, trimmed, and is off for an empty or unchanged one', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<DocNumberDialog open onClose={vi.fn()} current="F/ICT/04/0120" onSubmit={onSubmit} />);
        const send = screen.getByRole('button', { name: 'Simpan nomor' });
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Nomor dokumen'), { target: { value: ' F/ICT/04/0999 ' } });
        expect(send).toBeEnabled();
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('F/ICT/04/0999'));
    });

    it('says what happens to a signed copy already uploaded under the old number', () => {
        const { rerender } = render(<DocNumberDialog open onClose={vi.fn()} current="F/1" onSubmit={vi.fn()} />);
        expect(screen.queryByText(/form ber-TTD terbaru/i)).toBeNull();
        rerender(<DocNumberDialog open onClose={vi.fn()} current="F/1" signedUploaded onSubmit={vi.fn()} />);
        expect(screen.getByText(/ditulis ke form ber-TTD terbaru/i)).toBeInTheDocument();
        expect(screen.getByText(/foto atau scan.*menandatangani ulang/i)).toBeInTheDocument();
    });

    it('warns that a new number makes a new document version', () => {
        render(<DocNumberDialog open onClose={vi.fn()} current="F/1" onSubmit={vi.fn()} />);
        expect(screen.getByText(/versi baru/i)).toBeInTheDocument();
    });

    it('shows the backend message when the server refuses, not the generic axios one', async () => {
        const message = 'Nomor terlalu jauh dari urutan terakhir (F/ICT/04/0001); maksimal lompat 20';
        const refusal = Object.assign(new Error('Request failed with status code 400'), { response: { data: { message } } });
        render(<DocNumberDialog open onClose={vi.fn()} current="F/1" onSubmit={vi.fn(async () => { throw refusal; })} />);
        fireEvent.change(screen.getByLabelText('Nomor dokumen'), { target: { value: 'F/ICT/04/9999' } });
        fireEvent.click(screen.getByRole('button', { name: 'Simpan nomor' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
    });
});

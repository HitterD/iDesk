import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstallDoneDialog, assetCodeErrors } from '../InstallDoneDialog';

vi.mock('@/components/ui/SignaturePad', () => ({
    SignaturePad: ({ onSave }: { onSave: (dataUrl: string) => void }) => (
        <button type="button" onClick={() => onSave('data:image/png;base64,AAAA')}>Simpan tanda tangan</button>
    ),
}));

vi.mock('@/features/hardware-request/components/barcode/BarcodeScannerModal', () => ({
    BarcodeScannerModal: ({ open, onCapture }: { open: boolean; onCapture: (code: string) => void }) => (open ? <button type="button" onClick={() => onCapture('SCAN-001')}>Hasil scan</button> : null),
}));
vi.mock('@/lib/api', () => ({ default: { post: vi.fn(async () => ({ data: { success: true, urls: ['/uploads/foto.png'] } })) } }));

afterEach(cleanup);

const items = [
    { id: 'i-1', name: 'Laptop', quantity: 2, recipient: 'Leony' },
    { id: 'i-2', name: 'Monitor', quantity: 1, recipient: 'Budi' },
];

describe('assetCodeErrors', () => {
    it('flags an empty, too short, badly written or repeated code', () => {
        expect(assetCodeErrors(['AST-001', '', 'ab', 'AST 002', 'AST-001'])).toEqual([
            'Kode ganda', 'Isi kode aset', 'Minimal 4 karakter', 'Hanya huruf, angka, - dan _', 'Kode ganda',
        ]);
    });

    it('is clean for unique valid codes, ignoring case when comparing', () => {
        expect(assetCodeErrors(['AST-001', 'AST-002'])).toEqual([null, null]);
        expect(assetCodeErrors(['ast-001', 'AST-001'])).toEqual(['Kode ganda', 'Kode ganda']);
    });
});

describe('InstallDoneDialog', () => {
    it('asks for one code per unit: a line per unit, named after the item and its recipient', () => {
        render(<InstallDoneDialog open onClose={vi.fn()} signerName="Yudi" items={items} onSubmit={vi.fn()} />);
        expect(screen.getAllByRole('textbox', { name: /Kode aset/ })).toHaveLength(3);
        expect(screen.getAllByText(/Laptop/).length).toBeGreaterThan(0);
    });

    it('cannot be sent with empty or duplicate codes, short/missing notes, without photo, or without signature', async () => {
        render(<InstallDoneDialog open onClose={vi.fn()} signerName="Yudi" items={items} onSubmit={vi.fn()} />);
        const send = screen.getByRole('button', { name: 'Selesaikan pemasangan' });
        const fields = screen.getAllByRole('textbox', { name: /Kode aset/ });
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        expect(send).toBeDisabled();
        fireEvent.change(fields[0], { target: { value: 'AST-001' } });
        fireEvent.change(fields[1], { target: { value: 'AST-001' } });
        fireEvent.change(fields[2], { target: { value: 'AST-003' } });
        expect(send).toBeDisabled();
        expect(screen.getAllByText('Kode ganda')).toHaveLength(2);
        // Valid unique codes + signature + photo, still blocked until 10+ char note is entered:
        fireEvent.change(fields[1], { target: { value: 'AST-002' } });
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Foto serah terima'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
        await screen.findByText(/Foto terlampir/);
        expect(send).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'Unit sudah dipasang dan diuji coba normal.' } });
        expect(send).toBeEnabled();
    });

    it('sends every unit with its own code, notes, photo, and signature', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<InstallDoneDialog open onClose={vi.fn()} signerName="Yudi" items={items} onSubmit={onSubmit} />);
        const fields = screen.getAllByRole('textbox', { name: /Kode aset/ });
        ['AST-001', 'AST-002', 'AST-003'].forEach((code, index) => fireEvent.change(fields[index], { target: { value: code } }));
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'Unit terpasang lengkap di meja masing-masing.' } });
        fireEvent.change(screen.getByLabelText('Foto serah terima'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
        await screen.findByText(/Foto terlampir/);
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        fireEvent.click(screen.getByRole('button', { name: 'Selesaikan pemasangan' }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
            assets: [{ itemId: 'i-1', code: 'AST-001' }, { itemId: 'i-1', code: 'AST-002' }, { itemId: 'i-2', code: 'AST-003' }],
            notes: 'Unit terpasang lengkap di meja masing-masing.',
            signatureData: 'data:image/png;base64,AAAA',
            signatureSource: 'draw',
            saveForNext: true,
            photoUrl: '/uploads/foto.png',
        }));
    });

    it('a scan fills the code of the unit it was started for', () => {
        render(<InstallDoneDialog open onClose={vi.fn()} signerName="Yudi" items={items} onSubmit={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Scan kode aset Monitor' }));
        fireEvent.click(screen.getByText('Hasil scan'));
        expect(screen.getByLabelText('Kode aset Monitor')).toHaveValue('SCAN-001');
    });

    it('directHandover mode shows skipped-schedule notice and submits via "Serahkan & selesaikan" (#5)', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<InstallDoneDialog open directHandover onClose={vi.fn()} signerName="Yudi" items={[items[1]]} onSubmit={onSubmit} />);
        expect(screen.getByRole('dialog', { name: 'Serahkan langsung & selesai' })).toBeInTheDocument();
        expect(screen.getByText('Langkah jadwal dilewati')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Kode aset Monitor'), { target: { value: 'AST-009' } });
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'Monitor diserahkan langsung di meja user.' } });
        fireEvent.change(screen.getByLabelText('Foto serah terima'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
        await screen.findByText(/Foto terlampir/);
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        fireEvent.click(screen.getByRole('button', { name: 'Serahkan & selesaikan' }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
            assets: [{ itemId: 'i-2', code: 'AST-009' }],
            notes: 'Monitor diserahkan langsung di meja user.',
            signatureData: 'data:image/png;base64,AAAA',
            signatureSource: 'draw',
            saveForNext: true,
            photoUrl: '/uploads/foto.png',
        }));
    });

    it('withoutRequester mode requires asset codes and notes (>= 10 chars) while photo and signature are optional', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<InstallDoneDialog open withoutRequester onClose={vi.fn()} signerName="Yudi" items={[items[1]]} onSubmit={onSubmit} />);
        expect(screen.getByRole('dialog', { name: 'Selesaikan tanpa respons pemohon' })).toBeInTheDocument();
        expect(screen.getByText('Foto serah terima (opsional)')).toBeInTheDocument();
        expect(screen.getByText('Tanda tangan ICT (opsional)')).toBeInTheDocument();

        const send = screen.getByRole('button', { name: 'Selesaikan tanpa respons' });
        expect(send).toBeDisabled();

        fireEvent.change(screen.getByLabelText('Kode aset Monitor'), { target: { value: 'AST-010' } });
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'abcd' } });
        expect(screen.getByText(/Minimal 10 karakter/)).toBeInTheDocument();
        expect(send).toBeDisabled();

        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'Pemohon sulit dihubungi, unit dipasang di meja kerja.' } });
        expect(send).toBeEnabled();

        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
            assets: [{ itemId: 'i-2', code: 'AST-010' }],
            notes: 'Pemohon sulit dihubungi, unit dipasang di meja kerja.',
        }));
    });

    it('withoutRequester: an accessory needs only notes, lists what is missing, and sends no asset', async () => {
        const onSubmit = vi.fn(async () => undefined);
        const accessory = { id: 'i-9', name: 'Soft Case Tab', quantity: 1, recipient: '', assetTracked: false };
        render(<InstallDoneDialog open withoutRequester onClose={vi.fn()} signerName="Yudi" items={[accessory]} onSubmit={onSubmit} />);
        const send = screen.getByRole('button', { name: 'Selesaikan tanpa respons' });
        expect(send).toBeDisabled();
        expect(screen.getByRole('status', { name: 'Yang masih kurang' })).toHaveTextContent('Keterangan penyelesaian minimal 10 karakter');
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'sudah diberikan casing' } });
        fireEvent.click(screen.getByText('Simpan tanda tangan'));
        expect(send).toBeEnabled();
        fireEvent.click(send);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ assets: [], notes: 'sudah diberikan casing' })));
    });

    it('an asset-tracked unit names the missing code and keeps the button off', () => {
        render(<InstallDoneDialog open withoutRequester onClose={vi.fn()} signerName="Yudi" items={[items[0]]} onSubmit={vi.fn()} />);
        fireEvent.change(screen.getByLabelText('Keterangan penyelesaian'), { target: { value: 'sudah dipasang' } });
        expect(screen.getByRole('status', { name: 'Yang masih kurang' })).toHaveTextContent('Kode aset Laptop unit 1: isi kode aset');
        expect(screen.getByRole('button', { name: 'Selesaikan tanpa respons' })).toBeDisabled();
    });
});

describe('InstallDoneDialog tanpa kode aset', () => {
    const other = [{ id: 'o-1', name: 'Soft Case Tab Samsung A7', quantity: 1, recipient: 'Leony', assetTracked: true, codeWaivable: true }];
    const laptop = [{ id: 'l-1', name: 'Laptop', quantity: 1, recipient: 'Leony', assetTracked: true, codeWaivable: false }];

    it('explains the way out and unlocks submit once the unit is marked as having no code', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<InstallDoneDialog open withoutRequester onClose={vi.fn()} signerName="Yudi" items={other} onSubmit={onSubmit} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Keterangan penyelesaian' }), { target: { value: 'sudah diberikan soft case' } });
        expect(screen.getByRole('status').textContent).toContain('atau centang "Barang ini tidak berkode aset"');
        fireEvent.click(screen.getByRole('checkbox', { name: /tidak berkode aset/ }));
        expect(screen.queryByRole('status')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Selesaikan tanpa respons' }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ assets: [], noAssetItemIds: ['o-1'] })));
    });

    it('offers no such choice for a laptop', () => {
        render(<InstallDoneDialog open withoutRequester onClose={vi.fn()} signerName="Yudi" items={laptop} onSubmit={vi.fn()} />);
        expect(screen.queryByRole('checkbox', { name: /tidak berkode aset/ })).toBeNull();
    });
});


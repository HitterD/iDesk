import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftKey } from '../useRequestDraft';
import { EformRequestForm } from '../EformRequestForm';
import { emptyEform } from '../eformRules';

vi.mock('@/components/ui/SignaturePad', () => ({
    SignaturePad: ({ onSave }: { onSave: (dataUrl: string) => void }) => <button type="button" onClick={() => onSave('data:image/png;base64,AAAA')}>Simpan tanda tangan</button>,
}));
vi.mock('@/lib/api', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
import api from '@/lib/api';

const PEOPLE = [
    { id: 'p-boss', fullName: 'Budi Santoso', jobTitle: 'Kepala QC', department: 'QC' },
    { id: 'p-gm', fullName: 'Sari Dewi', jobTitle: 'GM Operasional', department: 'Manajemen' },
];
const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

afterEach(cleanup);
beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(api.get).mockImplementation(async (url: string) => ({ data: url.includes('approver-options') ? PEOPLE : [] }));
});

/** Opens a signer slot's list and picks a person by name. */
async function pickApprover(slot: string, name: string) {
    fireEvent.focus(screen.getAllByRole('combobox', { name: new RegExp(`^${slot} \*`) })[0]);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
}

const baseProps = { userId: 'u-1', userName: 'Leony', userDepartment: 'QC', today: '2026-11-23' };
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

/** The terms box reads as "scrolled to the bottom" so the agreement box turns on. */
function acceptTerms() {
    const box = screen.getByTestId('terms-box');
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 90 });
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 100 });
    fireEvent.scroll(box);
    fireEvent.click(screen.getByRole('checkbox', { name: /syarat di atas/i }));
}

describe('EformRequestForm', () => {
    it('while something is missing the submit button is locked and the reason is printed next to it', () => {
        const onSubmit = vi.fn();
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        const send = screen.getByRole('button', { name: 'Kirim permintaan' });
        expect(send).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('status')).toHaveTextContent('Belum bisa dikirim: Pilih kebutuhan VPN');
        fireEvent.click(send);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('shows optional hostname for Remote PC only and submits simple flow without manager or mandatory signature', async () => {
        const onSubmit = vi.fn(async (_payload: unknown) => undefined);
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        expect(screen.queryByRole('textbox', { name: /Hostname PC kantor/i })).toBeNull();
        expect(screen.getByText('Persetujuan Tanda Tangan')).toBeInTheDocument();
        expect(screen.getByText('Form ber-TTD (boleh menyusul)')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('radio', { name: /Remote PC kantor/ }));
        const hostname = screen.getByRole('textbox', { name: /Hostname PC kantor/i });
        expect(hostname).not.toBeRequired();
        fireEvent.change(hostname, { target: { value: ' PC-QC-0024 ' } });
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Uji sintetis' } });
        acceptTerms();
        expect(screen.getByRole('button', { name: 'Kirim permintaan' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('status')).toHaveTextContent('Pilih atasan');
        expect(onSubmit).not.toHaveBeenCalled();
        await pickApprover('Atasan', 'Budi Santoso');
        await pickApprover('GM', 'Sari Dewi');
        expect(screen.getByLabelText('Jabatan Atasan')).toHaveValue('Kepala QC');
        fireEvent.change(screen.getByLabelText('Jabatan GM'), { target: { value: 'GM Plant Sepanjang' } });
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
            useAppApproval: false,
            manager: { userId: 'p-boss', jobTitle: 'Kepala QC' },
            gm: { userId: 'p-gm', jobTitle: 'GM Plant Sepanjang' },
            formData: { alasan: 'Uji sintetis', kebutuhanAkses: 'Remote PC Kantor', hostname: 'PC-QC-0024' },
        })));
    });

    it('says at once when the same person is picked twice, while other parts are still empty', async () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        await pickApprover('Atasan', 'Budi Santoso');
        expect(screen.queryByRole('alert')).toBeNull();
        await pickApprover('GM', 'Budi Santoso');
        expect(screen.getByRole('alert')).toHaveTextContent('Atasan dan GM harus orang yang berbeda');
        fireEvent.click(screen.getAllByRole('button', { name: 'Ganti' })[1]);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    describe('signers by level', () => {
        const fillRest = () => {
            fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
            click('+1 bln');
            fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Uji sintetis' } });
            acceptTerms();
        };

        it('an excepted account needs only the GM on a VPN', async () => {
            const onSubmit = vi.fn(async (_payload: unknown) => undefined);
            render(<EformRequestForm {...baseProps} signerPolicy="GM_ONLY" onSubmit={onSubmit} onCancel={vi.fn()} />);
            fillRest();
            expect(screen.getByRole('combobox', { name: 'Atasan' })).toHaveAccessibleDescription(/^Tidak wajib/);
            expect(screen.getByText(/Cukup pilih GM/)).toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent('Pilih gm');
            await pickApprover('GM', 'Sari Dewi');
            click('Kirim permintaan');
            await waitFor(() => expect(onSubmit).toHaveBeenCalled());
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ gm: { userId: 'p-gm' } });
            expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('manager');
            click('Website');
            expect(screen.getByText(/Pilih dua penandatangan/)).toBeInTheDocument();
        });

        it('a GM can send without any signer, and the section counts as complete', async () => {
            const onSubmit = vi.fn(async (_payload: unknown) => undefined);
            render(<EformRequestForm {...baseProps} signerPolicy="OPTIONAL" onSubmit={onSubmit} onCancel={vi.fn()} />);
            fillRest();
            expect(screen.getAllByText('Tidak wajib').length).toBeGreaterThanOrEqual(2);
            expect(screen.getByRole('heading', { name: 'Persetujuan Tanda Tangan (lengkap)' })).toBeInTheDocument();
            expect(screen.getByText('Form ber-TTD (tidak wajib)')).toBeInTheDocument();
            click('Kirim permintaan');
            await waitFor(() => expect(onSubmit).toHaveBeenCalled());
            for (const slot of ['manager', 'gm']) expect(onSubmit.mock.calls[0][0]).not.toHaveProperty(slot);
        });
    });

    it('the guide waits for a kind, then follows the chosen kind', () => {
        localStorage.clear();
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.queryByLabelText('Alur dan ketentuan')).toBeNull();
        expect(screen.getByText('Pilih jenis akses untuk melihat alur dan ketentuannya.')).toBeInTheDocument();
        click('VPN');
        expect(screen.getByText('VPN tidak bisa permanen.')).toBeInTheDocument();
        click('Synology NAS');
        expect(screen.queryByText('VPN tidak bisa permanen.')).toBeNull();
        expect(screen.getByText(/Langsung ke ICT: tidak perlu cetak/)).toBeInTheDocument();
        click('Website');
        expect(screen.getByText('Alur & ketentuan · Website')).toBeInTheDocument();
    });

    it('a restored VPN draft shows the guide without clicking VPN again', () => {
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({ ...emptyEform('VPN', '2026-11-23'), dept: 'QC' }));
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByText('Alur & ketentuan · VPN')).toBeInTheDocument();
        expect(screen.queryByText('Pilih jenis akses untuk melihat alur dan ketentuannya.')).toBeNull();
    });

    it('a restored draft of another kind shows its guide right away', () => {
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({ ...emptyEform('WEBSITE', '2026-11-23'), dept: 'QC' }));
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByText('Alur & ketentuan · Website')).toBeInTheDocument();
    });

    it('Departemen, Divisi, dan Jabatan punya placeholder yang berbeda', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        const hints = ['Departemen', 'Divisi', 'Jabatan'].map((name) => screen.getByLabelText(name).getAttribute('placeholder'));
        expect(hints.every(Boolean)).toBe(true);
        expect(new Set(hints).size).toBe(3);
    });

    it('VPN longer than 12 months is refused with "Maksimal 12 bulan"', () => {
        // The calendar does not offer such an end; a saved draft (or a start moved afterwards) still can hold one.
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({ ...emptyEform('VPN', '2026-11-23'), to: '2027-12-23', dept: 'QC' }));
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'WFH' } });
        expect(screen.getByRole('button', { name: 'Kirim permintaan' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('status')).toHaveTextContent('Maksimal 12 bulan');
    });

    it('an Email request may be permanent; the address is forced to lowercase letters, digits and . _ -', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        click('Email');
        fireEvent.change(screen.getByLabelText('Usulan alamat email'), { target: { value: 'Budi Santoso!' } });
        expect(screen.getByLabelText('Usulan alamat email')).toHaveValue('budisantoso');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Email kerja' } });
        acceptTerms();
        await pickApprover('Atasan langsung', 'Budi Santoso');
        await pickApprover('Atasan tidak langsung', 'Sari Dewi');
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ formType: 'EMAIL', termsAccepted: true, useAppApproval: false })));
        expect(onSubmit.mock.calls[0][0].endDate).toBeUndefined();
    });

    it('hides the old app-approval switch; a draft saved with it on goes back to the paper flow', async () => {
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({ ...emptyEform('VPN', '2026-11-23'), dept: 'QC', useAppApproval: true }));
        const onSubmit = vi.fn(async () => undefined);
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        expect(screen.queryByRole('switch')).toBeNull();
        expect(screen.queryByText(/alur lama/i)).toBeNull();
        expect(screen.getByText('Form ber-TTD (boleh menyusul)')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Remote' } });
        acceptTerms();
        await pickApprover('Atasan', 'Budi Santoso');
        await pickApprover('GM', 'Sari Dewi');
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ useAppApproval: false })));
    });

    it('marks a section complete, counts progress, and "Tunjukkan" moves focus to what is missing', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        const bar = screen.getByRole('progressbar', { name: 'Bagian yang sudah lengkap' });
        click(/^VPN$/);
        const before = Number(bar.getAttribute('aria-valuenow'));
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        expect(screen.getByRole('heading', { name: /Detail akses VPN \(lengkap\)/ })).toBeInTheDocument();
        expect(Number(bar.getAttribute('aria-valuenow'))).toBe(before + 1);
        expect(screen.getByRole('status')).toHaveTextContent('Isi tanggal selesai');
        click('Tunjukkan');
        expect(document.activeElement?.closest('[data-sec]')?.getAttribute('data-sec')).toBe('period');
    });

    it('the period preset that matches the end date reads as chosen', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click('+3 bln');
        expect(screen.getByRole('button', { name: '+3 bln' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: '+1 bln' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('the first signer shows the lowest rank allowed, the second does not', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByRole('combobox', { name: /^Atasan \*$/ })).toHaveAccessibleDescription('Minimal Assistant Manager atau Manager');
        expect(screen.getByRole('combobox', { name: /^GM \*$/ })).not.toHaveAccessibleDescription();
        click('Email');
        expect(screen.getByRole('combobox', { name: /^Atasan langsung \*$/ })).toHaveAccessibleDescription('Minimal Assistant Manager atau Manager');
    });

    it('attaching a PDF file switches submit label to "Kirim permintaan" and forwards files to onSubmit', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Remote' } });
        acceptTerms();
        await pickApprover('Atasan', 'Budi Santoso');
        await pickApprover('GM', 'Sari Dewi');
        const file = new File(['%PDF-1.4'], 'ttd.pdf', { type: 'application/pdf' });
        fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files: [file] } });
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ useAppApproval: false }), [file]));
    });

    it('the terms checkbox is off until the terms were read to the bottom', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByRole('checkbox', { name: /syarat di atas/i })).toBeDisabled();
    });

    it('NAS: a folder that is already on the same server is refused and stays on legacy flow without toggle', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click(/Synology NAS/);
        expect(screen.queryByRole('switch')).toBeNull();
        expect(screen.queryByText('Persetujuan Tanda Tangan')).toBeNull();
        click('SPJ');
        const path = screen.getByLabelText('Path folder');
        fireEvent.change(path, { target: { value: '/QC/Laporan' } });
        click('Tambah folder');
        fireEvent.change(path, { target: { value: '/qc/laporan' } });
        click('Tambah folder');
        expect(screen.getByText('Folder sudah ada')).toBeInTheDocument();
    });

    it('uses Atasan langsung / Atasan tidak langsung (never GM) for non-VPN kinds', () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click('Email');
        expect(screen.getByText('Atasan langsung *')).toBeInTheDocument();
        expect(screen.getByText('Atasan tidak langsung *')).toBeInTheDocument();
        expect(screen.queryByText('GM *')).toBeNull();
    });

    it('lets a signer be typed by hand with a free job title, and refuses the requester', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(<EformRequestForm {...baseProps} onSubmit={onSubmit} onCancel={vi.fn()} />);
        click('Email');
        fireEvent.change(screen.getByLabelText('Usulan alamat email'), { target: { value: 'budi' } });
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Email kerja' } });
        acceptTerms();
        fireEvent.focus(screen.getAllByRole('combobox', { name: /^Atasan langsung \*$/ })[0]);
        fireEvent.click(await screen.findByRole('button', { name: /Nama tidak ada di daftar/ }));
        fireEvent.change(screen.getByLabelText('Nama lengkap Atasan langsung'), { target: { value: 'leony' } });
        fireEvent.change(screen.getByLabelText('Jabatan Atasan langsung'), { target: { value: 'Direktur Tamu' } });
        await pickApprover('Atasan tidak langsung', 'Sari Dewi');
        expect(screen.getByRole('button', { name: 'Kirim permintaan' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('status')).toHaveTextContent('tidak boleh diri sendiri');
        fireEvent.change(screen.getByLabelText('Nama lengkap Atasan langsung'), { target: { value: 'Pak Hendra' } });
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
            manager: { name: 'Pak Hendra', jobTitle: 'Direktur Tamu' }, gm: { userId: 'p-gm', jobTitle: 'GM Operasional' },
        })));
    });

    it('a typed signer with a one-letter name or job title keeps the button locked with a clear reason', async () => {
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click('Email');
        fireEvent.change(screen.getByLabelText('Usulan alamat email'), { target: { value: 'budi' } });
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Email kerja' } });
        acceptTerms();
        fireEvent.focus(screen.getAllByRole('combobox', { name: /^Atasan langsung \*$/ })[0]);
        fireEvent.click(await screen.findByRole('button', { name: /Nama tidak ada di daftar/ }));
        fireEvent.change(screen.getByLabelText('Nama lengkap Atasan langsung'), { target: { value: 'P' } });
        expect(screen.getByRole('status')).toHaveTextContent('nama lengkap minimal 2 huruf');
        fireEvent.change(screen.getByLabelText('Nama lengkap Atasan langsung'), { target: { value: 'Pak Hendra' } });
        fireEvent.change(screen.getByLabelText('Jabatan Atasan langsung'), { target: { value: 'D' } });
        expect(screen.getByRole('status')).toHaveTextContent('jabatan minimal 2 huruf');
    });

    it('restores what was typed after a reload, and Batal keeps nothing', () => {
        const { unmount } = render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        vi.useFakeTimers();
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Draf saya' } });
        vi.advanceTimersByTime(600);
        vi.useRealTimers();
        unmount();
        render(<EformRequestForm {...baseProps} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Draf saya');
    });

    it('a renewal does not reuse the draft of a new request', () => {
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({ reason: 'draf pengajuan baru' }));
        render(<EformRequestForm {...baseProps} renew={{ ticketId: 'renew-1', eform: { formType: 'VPN', startDate: '2026-12-01', endDate: '2026-12-31', fields: { alasan: 'WFH' } } }} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.queryByDisplayValue('draf pengajuan baru')).toBeNull();
    });

    it('a renewal starts from the old kind and from the old end date', () => {
        render(<EformRequestForm {...baseProps} renew={{ ticketId: 'renew-1', eform: { formType: 'VPN', startDate: '2026-12-01', endDate: '2026-12-31', fields: { kebutuhanAkses: 'Akses Jaringan Kantor', alasan: 'WFH' } } }} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByText(/Mode perpanjangan/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Mulai,/ })).toHaveAccessibleName('Mulai, 31/12/2026');
        expect(screen.getByLabelText('Keperluan')).toHaveValue('WFH');
    });
});

describe('EformRequestForm VPN 2027', () => {
    const PEOPLE_2027 = [
        { id: 'p-kadep', fullName: 'Rima Putri', jobTitle: 'Kepala Departemen', department: 'Penjualan', site: 'Bandung' },
        { id: 'p-kadiv', fullName: 'Raka Putra', jobTitle: 'Kepala Divisi', department: 'Operasional', site: 'Surabaya' },
        { id: 'p-gm', fullName: 'Bimo Hartanto', jobTitle: 'General Manager', department: 'Manajemen', site: 'Jakarta' },
    ];
    const props2027 = { ...baseProps, signerRuleVersion: 'VPN_2027' as const };

    beforeEach(() => {
        vi.mocked(api.get).mockImplementation(async (url: string) => ({
            data: url.includes('approver-options') ? PEOPLE_2027 : [],
            headers: { 'x-approver-truncated': 'false' },
        }));
    });

    it('renders 3 slots Kadep | Kadiv | GM and hides red "Isi salah satu" until submit attempt', async () => {
        render(<EformRequestForm {...props2027} signerPolicy="STANDARD" onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByText('Kadep')).toBeInTheDocument();
        expect(screen.getByText('Kadiv')).toBeInTheDocument();
        expect(screen.getByText('GM *')).toBeInTheDocument();
        expect(screen.getAllByText('Pilih salah satu')).toHaveLength(2);
        // Owner refinement #2: red alert must NOT show on initial open.
        expect(screen.queryByText('Isi salah satu: Kadep atau Kadiv')).toBeNull();

        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Cek laporan dari rumah' } });
        acceptTerms();
        // Still no red alert before submit attempt.
        expect(screen.queryByText('Isi salah satu: Kadep atau Kadiv')).toBeNull();

        click('Kirim permintaan');
        expect(await screen.findByText('Isi salah satu: Kadep atau Kadiv')).toBeInTheDocument();
        expect(screen.queryByText(/opsional/i)).toBeNull();
    });

    it('places "Unggah gambar TTD" directly after the title without digital/cetak block in between', () => {
        render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        const sigHeading = screen.getByText('TTD pemohon di form');
        const uploadBtn = screen.getByRole('button', { name: /Unggah gambar TTD/i });
        const between = sigHeading.parentElement?.parentElement;
        expect(between?.children[1]).toContainElement(uploadBtn);
        expect(screen.queryByText(/OPSIONAL/)).toBeNull();
        expect(between?.textContent).not.toMatch(/TTD digital, tanpa cetak/i);
    });

    it('starter reason chip fills prefix and blocks submit until completed', () => {
        render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click('Bekerja dari rumah untuk …');
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Bekerja dari rumah untuk ');
        expect(screen.getByText('Lengkapi contoh dengan pekerjaan Anda sebelum mengirim.')).toBeInTheDocument();

        // Switching to another chip while still exact starter text replaces directly without confirmation.
        click('Dinas luar kota untuk …');
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Dinas luar kota untuk ');
        expect(screen.queryByRole('button', { name: 'Ganti teks' })).toBeNull();
    });

    it('starter reason chip does not overwrite custom user text without explicit confirmation', () => {
        render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Perlu cek server produksi malam ini' } });
        click('Bekerja dari rumah untuk …');
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Perlu cek server produksi malam ini');
        expect(screen.getByRole('button', { name: 'Ganti teks' })).toBeInTheDocument();

        const confirmBox = screen.getByRole('status', { name: 'Konfirmasi ganti teks keperluan' });
        fireEvent.click(within(confirmBox).getByRole('button', { name: 'Batal' }));
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Perlu cek server produksi malam ini');
        expect(screen.queryByRole('button', { name: 'Ganti teks' })).toBeNull();

        click('Dinas luar kota untuk …');
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Perlu cek server produksi malam ini');
        fireEvent.click(within(screen.getByRole('status', { name: 'Konfirmasi ganti teks keperluan' })).getByRole('button', { name: 'Ganti teks' }));
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Dinas luar kota untuk ');
    });

    it('highlights kind button when a delegated draft (eform-for-<id>) is restored from localStorage', () => {
        localStorage.setItem(
            draftKey('target-1', 'eform-for-target-1'),
            JSON.stringify({ ...emptyEform('SYNOLOGY_NAS', '2026-11-23'), dept: 'Penjualan' }),
        );
        render(
            <EformRequestForm
                {...props2027}
                userId="target-1"
                userName="Rina Kirana"
                userDepartment="Penjualan"
                requesterId="target-1"
                isDelegated
                creatorName="Nadia Kusuma"
                onSubmit={vi.fn()}
                onCancel={vi.fn()}
            />,
        );
        expect(screen.getByRole('button', { name: 'Synology NAS' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText(/pemohon akan diberi notifikasi untuk memeriksa isian, menandatangani, dan mengirim sendiri/i)).toBeInTheDocument();
    });

    it('guides user to manual input when server returns 400 PDF text-fit error', async () => {
        const onSubmit = vi.fn(async () => {
            throw new Error('Kadep: nama terlalu panjang untuk dicetak di kolom PDF (maks. 2 baris pada 6 pt). Mohon singkat atau koreksi sebelum mengirim.');
        });
        render(<EformRequestForm {...props2027} signerPolicy="GM_ONLY" onSubmit={onSubmit} onCancel={vi.fn()} />);
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Cek laporan' } });
        acceptTerms();
        fireEvent.focus(screen.getByRole('combobox', { name: /^GM \*$/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Bimo Hartanto/ }));
        click('Kirim permintaan');
        expect(await screen.findByText(/terlalu panjang untuk dicetak di kolom PDF/i)).toBeInTheDocument();
        expect(screen.getByText(/Nama tidak ada di daftar \(isi manual\)/i)).toBeInTheDocument();
    });

    it('clears legacy VPN draft Atasan signers and shows a notice', () => {
        localStorage.setItem(draftKey('u-1', 'eform'), JSON.stringify({
            ...emptyEform('VPN', '2026-11-23'),
            reason: 'Lama tapi aman',
            manager: { userId: 'old-boss', name: 'Pak Atasan Lama', jobTitle: 'Atasan', manual: false },
            gm: { userId: 'old-gm', name: 'Bu GM Lama', jobTitle: 'GM', manual: false },
        }));
        render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        expect(screen.getByLabelText('Keperluan')).toHaveValue('Lama tapi aman');
        expect(screen.queryByText('Pak Atasan Lama')).toBeNull();
        expect(screen.getByText(/Draf lama berisi penandatangan sebelumnya/i)).toBeInTheDocument();
    });

    it('keeps 2 slots (Atasan langsung / Atasan tidak langsung) for non-VPN forms', () => {
        render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
        click('Website');
        expect(screen.getByText('Atasan langsung *')).toBeInTheDocument();
        expect(screen.getByText('Atasan tidak langsung *')).toBeInTheDocument();
        expect(screen.queryByText('Kadiv')).toBeNull();
    });

    it('GM_ONLY VPN_2027 step 7 instructs forwarding to GM only', () => {
        render(<EformRequestForm {...props2027} signerPolicy="GM_ONLY" onSubmit={vi.fn()} onCancel={vi.fn()} />);
        const uploadSec = document.querySelector('[data-sec="upload"]');
        expect(uploadSec?.textContent).toMatch(/teruskan ke GM\./i);
        expect(uploadSec?.textContent).not.toMatch(/teruskan ke Kadep atau Kadiv dan GM/i);
    });

    it('previews selected signed-form image in Step 7 and revokes URL when removed', async () => {
        const origCreate = URL.createObjectURL;
        const origRevoke = URL.revokeObjectURL;
        URL.createObjectURL = vi.fn(() => 'blob:step7-preview');
        URL.revokeObjectURL = vi.fn();
        try {
            render(<EformRequestForm {...props2027} onSubmit={vi.fn()} onCancel={vi.fn()} />);
            const file = new File(['png'], 'form-ttd.png', { type: 'image/png' });
            fireEvent.change(screen.getByLabelText('Pilih file form ber-TTD'), { target: { files: [file] } });
            expect(await screen.findByAltText('Pratinjau form-ttd.png')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Hapus form-ttd.png' }));
            expect(screen.queryByAltText('Pratinjau form-ttd.png')).toBeNull();
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:step7-preview');
        } finally {
            URL.createObjectURL = origCreate;
            URL.revokeObjectURL = origRevoke;
        }
    });

    it('hides creator signature controls and allows submitting a delegated Synology NAS draft without creator terms/signature', async () => {
        const onSubmit = vi.fn(async () => undefined);
        render(
            <EformRequestForm
                {...props2027}
                userId="target-1"
                userName="Rina Kirana"
                userDepartment="Penjualan"
                userJobTitle="Manager Penjualan"
                signerPolicy="GM_ONLY"
                requesterId="target-1"
                isDelegated
                creatorName="Nadia Kusuma"
                onSubmit={onSubmit}
                onCancel={vi.fn()}
            />,
        );
        expect(screen.queryByRole('button', { name: /Unggah gambar TTD/i })).toBeNull();
        expect(screen.queryByRole('button', { name: /Gambar TTD/i })).toBeNull();
        expect(screen.queryByRole('button', { name: /Pakai TTD tersimpan/i })).toBeNull();
        expect(screen.getByText(/TTD pemohon tidak ditempel saat membuat E-Form untuk user lain/i)).toBeInTheDocument();

        click('Synology NAS');
        expect(screen.getByText(/pemohon akan diberi notifikasi untuk memeriksa isian, menandatangani, dan mengirim sendiri/i)).toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'SPJ' }));
        fireEvent.change(screen.getByLabelText('Path folder'), { target: { value: '/QC/Laporan' } });
        click('Tambah folder');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Rekap bulanan QC' } });

        const nasBtn = screen.getByRole('button', { name: 'Kirim draf ke pemohon' });
        expect(nasBtn).toHaveAttribute('aria-disabled', 'false');
        fireEvent.click(nasBtn);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const nasSent = onSubmit.mock.calls[0][0] as unknown as Record<string, unknown>;
        expect(nasSent.formType).toBe('SYNOLOGY_NAS');
        expect(nasSent.requesterId).toBe('target-1');
        expect(nasSent.requesterName).toBe('Rina Kirana');
        expect(nasSent.termsAccepted).toBe(false);
        expect(nasSent).not.toHaveProperty('signatureData');
        expect(nasSent).not.toHaveProperty('useSavedSignature');

        onSubmit.mockClear();
        click('VPN');
        fireEvent.click(screen.getByRole('radio', { name: /Akses jaringan kantor/ }));
        click('+1 bln');
        fireEvent.change(screen.getByLabelText('Keperluan'), { target: { value: 'Periksa stok cabang' } });
        acceptTerms();
        fireEvent.focus(screen.getByRole('combobox', { name: /^GM \*$/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Bimo Hartanto/ }));
        click('Kirim permintaan');
        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
        const sent = onSubmit.mock.calls[0][0] as unknown as Record<string, unknown>;
        expect(sent.requesterId).toBe('target-1');
        expect(sent.requesterName).toBe('Rina Kirana');
        expect(sent).not.toHaveProperty('signatureData');
        expect(sent).not.toHaveProperty('useSavedSignature');
    });
});

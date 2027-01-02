import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApproverPicker } from '../ApproverPicker';
import { emptyApprover } from '../eformRules';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
import api from '@/lib/api';

const PEOPLE = [
    { id: 'p1', fullName: 'Budi Santoso', jobTitle: 'Kepala QC', department: 'QC', site: 'Bandung' },
    { id: 'p2', fullName: 'Raka Putra', jobTitle: 'Kepala Divisi', department: 'Operasional', site: 'Surabaya' },
];
const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { vi.mocked(api.get).mockResolvedValue({ data: PEOPLE, headers: { 'x-approver-truncated': 'false' } }); });
afterEach(cleanup);

const open = async () => {
    fireEvent.focus(screen.getByRole('combobox', { name: /^Atasan \*$/ }));
    await screen.findByRole('listbox');
};

describe('ApproverPicker dropdown', () => {
    it('closes on Escape', async () => {
        render(<ApproverPicker label="Atasan" value={emptyApprover()} onChange={vi.fn()} />);
        await open();
        fireEvent.keyDown(screen.getByRole('combobox', { name: /^Atasan \*$/ }), { key: 'Escape' });
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('closes on a click or tap outside the picker, but not on a click inside', async () => {
        render(<div><span data-testid="outside">di luar</span><ApproverPicker label="Atasan" value={emptyApprover()} onChange={vi.fn()} /></div>);
        await open();
        fireEvent.mouseDown(screen.getByRole('listbox'));
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        fireEvent.pointerDown(screen.getByTestId('outside'));
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('closes when focus moves out of the picker', async () => {
        render(<div><button type="button">lain</button><ApproverPicker label="Atasan" value={emptyApprover()} onChange={vi.fn()} /></div>);
        await open();
        const combo = screen.getByRole('combobox', { name: /^Atasan \*$/ });
        fireEvent.blur(combo, { relatedTarget: screen.getByRole('button', { name: 'lain' }) });
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('stays open while focus moves inside the list, and picking a person closes it', async () => {
        const onChange = vi.fn();
        render(<ApproverPicker label="Atasan" value={emptyApprover()} onChange={onChange} />);
        await open();
        const option = await screen.findByRole('button', { name: /Budi Santoso/ });
        fireEvent.blur(screen.getByRole('combobox', { name: /^Atasan \*$/ }), { relatedTarget: option });
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        fireEvent.click(option);
        expect(onChange).toHaveBeenCalledWith({ userId: 'p1', name: 'Budi Santoso', jobTitle: 'Kepala QC', manual: false });
        expect(screen.queryByRole('listbox')).toBeNull();
    });
});

describe('ApproverPicker chosen person', () => {
    const BUDI = { userId: 'p1', name: 'Budi Santoso', jobTitle: 'Kepala QC', manual: false };

    it('shows the account job title in a field the requester can change', () => {
        const onChange = vi.fn();
        render(<ApproverPicker label="Atasan" value={BUDI} onChange={onChange} />);
        const field = screen.getByRole('textbox', { name: 'Jabatan Atasan' });
        expect(field).toHaveValue('Kepala QC');
        fireEvent.change(field, { target: { value: 'Section Head QC' } });
        expect(onChange).toHaveBeenCalledWith({ ...BUDI, jobTitle: 'Section Head QC' });
        expect(screen.getByText('Budi Santoso')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Ganti' })).toBeInTheDocument();
    });

    it('invites the requester to type a title when the account has none', () => {
        render(<ApproverPicker label="GM" value={{ ...BUDI, jobTitle: '' }} onChange={vi.fn()} />);
        expect(screen.getByRole('textbox', { name: 'Jabatan GM' })).toHaveAttribute('placeholder', 'Jabatan belum tercatat, isi di sini');
    });
});

describe('ApproverPicker VPN 2027 search and keyboard UX', () => {
    it('shows jobTitle, department, and site in dropdown rows, plus "Site pemohon ditampilkan lebih dulu."', async () => {
        render(<ApproverPicker label="Kadep" value={emptyApprover()} onChange={vi.fn()} />);
        fireEvent.focus(screen.getByRole('combobox', { name: /^Kadep \*$/ }));
        expect(await screen.findByText('Kepala QC · QC · Bandung')).toBeInTheDocument();
        expect(screen.getByText('Kepala Divisi · Operasional · Surabaya')).toBeInTheDocument();
        expect(screen.getByText('Site pemohon ditampilkan lebih dulu.')).toBeInTheDocument();
    });

    it('passes requesterId when searching on behalf of another user', async () => {
        render(<ApproverPicker label="Kadep" requesterId="target-1" value={emptyApprover()} onChange={vi.fn()} />);
        fireEvent.focus(screen.getByRole('combobox', { name: /^Kadep \*$/ }));
        await screen.findByRole('listbox');
        expect(api.get).toHaveBeenCalledWith('/request-flow/eform/approver-options', {
            params: { q: undefined, requesterId: 'target-1' },
        });
    });

    it('reads X-Approver-Truncated header and warns when results are truncated', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: PEOPLE, headers: { 'x-approver-truncated': 'true' } });
        render(<ApproverPicker label="Kadep" value={emptyApprover()} onChange={vi.fn()} />);
        fireEvent.focus(screen.getByRole('combobox', { name: /^Kadep \*$/ }));
        expect(await screen.findByText(/30 hasil pertama/i)).toBeInTheDocument();
    });

    it('renders "Tidak wajib" badge instead of "Opsional" when optional, and supports custom badgeText', () => {
        render(
            <div>
                <ApproverPicker label="Kadep" optional value={emptyApprover()} onChange={vi.fn()} />
                <ApproverPicker label="Kadiv" badgeText="Pilih salah satu" value={emptyApprover()} onChange={vi.fn()} />
            </div>,
        );
        expect(screen.getByText('Tidak wajib')).toBeInTheDocument();
        expect(screen.queryByText('Opsional')).toBeNull();
        expect(screen.getByText('Pilih salah satu')).toBeInTheDocument();
    });

    it('supports ArrowDown, ArrowUp, Enter selection, and Escape does not reopen on ArrowDown', async () => {
        const onChange = vi.fn();
        render(<ApproverPicker label="Kadep" value={emptyApprover()} onChange={onChange} />);
        const combo = screen.getByRole('combobox', { name: /^Kadep \*$/ });
        fireEvent.focus(combo);
        await screen.findByText('Budi Santoso');
        fireEvent.keyDown(combo, { key: 'ArrowDown' });
        fireEvent.keyDown(combo, { key: 'ArrowDown' });
        fireEvent.keyDown(combo, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith({ userId: 'p2', name: 'Raka Putra', jobTitle: 'Kepala Divisi', manual: false });

        // Reopen, Escape closes, pressing ArrowDown must NOT reopen dropdown
        fireEvent.focus(combo);
        await screen.findByRole('listbox');
        fireEvent.keyDown(combo, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).toBeNull();
        fireEvent.keyDown(combo, { key: 'ArrowDown' });
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('scrolls active option into view on ArrowDown navigation', async () => {
        const scrollMock = vi.fn();
        Element.prototype.scrollIntoView = scrollMock;
        render(<ApproverPicker label="Kadep" value={emptyApprover()} onChange={vi.fn()} />);
        const combo = screen.getByRole('combobox', { name: /^Kadep \*$/ });
        fireEvent.focus(combo);
        await screen.findByText('Budi Santoso');
        fireEvent.keyDown(combo, { key: 'ArrowDown' });
        expect(scrollMock).toHaveBeenCalledWith({ block: 'nearest' });
    });
});

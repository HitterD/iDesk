import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApproverPicker } from '../ApproverPicker';
import { emptyApprover } from '../eformRules';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
import api from '@/lib/api';

const PEOPLE = [{ id: 'p1', fullName: 'Budi Santoso', jobTitle: 'Kepala QC', department: 'QC' }];
const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { vi.mocked(api.get).mockResolvedValue({ data: PEOPLE }); });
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

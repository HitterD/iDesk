import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeriodPicker } from '../PeriodPicker';

afterEach(cleanup);

describe('PeriodPicker', () => {
    it('offers the presets of the kind; a preset sets the end date from the start', () => {
        const onChange = vi.fn();
        render(<PeriodPicker kind="VPN" from="2026-11-23" to="" onChange={onChange} />);
        fireEvent.click(screen.getByRole('button', { name: '+3 bln' }));
        expect(onChange).toHaveBeenCalledWith({ from: '2026-11-23', to: '2027-02-23' });
    });

    it('a permanent kind can be left without an end date', () => {
        const onChange = vi.fn();
        render(<PeriodPicker kind="EMAIL" from="2026-11-23" to="2027-01-01" onChange={onChange} />);
        fireEvent.click(screen.getByRole('button', { name: 'Permanen' }));
        expect(onChange).toHaveBeenCalledWith({ from: '2026-11-23', to: '' });
    });

    it('says how long the access lasts, and warns past 12 months for VPN', () => {
        const { rerender } = render(<PeriodPicker kind="VPN" from="2026-11-23" to="2026-12-23" onChange={vi.fn()} />);
        expect(screen.getByText(/30 hari/)).toBeInTheDocument();
        rerender(<PeriodPicker kind="VPN" from="2026-11-23" to="2027-12-23" onChange={vi.fn()} />);
        expect(screen.getByText(/melebihi 12 bulan/)).toBeInTheDocument();
    });

    it('an end before the start is called out; no end date reads Permanen for a permanent kind', () => {
        const { rerender } = render(<PeriodPicker kind="VPN" from="2026-11-23" to="2026-11-20" onChange={vi.fn()} />);
        expect(screen.getByText('Tanggal selesai sebelum mulai')).toBeInTheDocument();
        rerender(<PeriodPicker kind="WEBSITE" from="2026-11-23" to="" onChange={vi.fn()} />);
        expect(screen.getByText('Permanen', { selector: 'span' })).toBeInTheDocument();
    });

    it('typing a date reports it, and the end field cannot go before the start', () => {
        const onChange = vi.fn();
        render(<PeriodPicker kind="VPN" from="2026-11-23" to="" onChange={onChange} />);
        const end = screen.getByLabelText(/Sampai/);
        expect(end).toHaveAttribute('min', '2026-11-23');
        fireEvent.change(end, { target: { value: '2027-01-01' } });
        expect(onChange).toHaveBeenCalledWith({ from: '2026-11-23', to: '2027-01-01' });
    });

    describe('on the iDesk calendar (Mode Ubah)', () => {
        const day = (n: number) => Array.from(document.querySelectorAll<HTMLButtonElement>('.calendar-day:not(.outside-month)')).find((el) => el.textContent === String(n))!;

        it('shows DD/MM/YYYY and reports the picked day as YYYY-MM-DD', () => {
            const onChange = vi.fn();
            render(<PeriodPicker calendar kind="VPN" from="2027-01-01" to="2027-12-31" onChange={onChange} />);
            expect(screen.getByRole('button', { name: 'Mulai, 01/01/2027' })).toHaveTextContent('01/01/2027');
            fireEvent.click(screen.getByRole('button', { name: 'Sampai, 31/12/2027' }));
            fireEvent.click(day(15));
            expect(onChange).toHaveBeenCalledWith({ from: '2027-01-01', to: '2027-12-15' });
            expect(document.querySelector('input[type="date"]')).toBeNull();
        });

        it('cannot end before the start', () => {
            render(<PeriodPicker calendar kind="VPN" from="2027-01-10" to="2027-01-20" onChange={vi.fn()} />);
            fireEvent.click(screen.getByRole('button', { name: /^Sampai,/ }));
            expect(day(9)).toBeDisabled();
            expect(day(10)).toBeEnabled();
        });

        it('cannot end later than 12 months for a limited kind', () => {
            render(<PeriodPicker calendar kind="VPN" from="2027-01-10" to="2028-01-05" onChange={vi.fn()} />);
            fireEvent.click(screen.getByRole('button', { name: /^Sampai,/ }));
            expect(day(11)).toBeEnabled();
            expect(day(12)).toBeDisabled();
        });

        it('has no end limit for a permanent kind, which reads Permanen while empty', () => {
            render(<PeriodPicker calendar kind="EMAIL" from="2027-01-10" to="" onChange={vi.fn()} />);
            expect(screen.getByRole('button', { name: 'Sampai, Permanen' })).toBeInTheDocument();
            expect(screen.getByText('(pilih Permanen bila tanpa batas)')).toBeInTheDocument();
        });

        it('"Today" does not get around the limits', () => {
            const onChange = vi.fn();
            render(<PeriodPicker calendar kind="VPN" from="2999-01-01" to="2999-02-01" onChange={onChange} />);
            fireEvent.click(screen.getByRole('button', { name: /^Sampai,/ }));
            expect(screen.getByRole('button', { name: 'Today' })).toBeDisabled();
            expect(onChange).not.toHaveBeenCalled();
        });
    });
});

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { TicketHeader } from '../TicketHeader';

vi.mock('../useTicketHold', () => ({ useTicketHold: () => null }));

const ticket = {
    id: 't-1', ticketNumber: 'TKT-1', title: 'Judul tiket yang sangat panjang sekali '.repeat(4), description: 'x', status: 'OPEN', priority: 'MEDIUM',
    createdAt: '2026-11-02T08:00:00Z', messages: [], user: { fullName: 'Budi' },
} as never;

const renderHeader = (props: object = {}) => render(
    <MemoryRouter><TicketHeader ticket={ticket} onCancel={vi.fn()} onResolve={vi.fn()} onForward={vi.fn()} {...props} /></MemoryRouter>,
);

describe('TicketHeader overflow', () => {
    it('judul memakai tooltip judul lengkap', () => {
        renderHeader();
        const h1 = screen.getByRole('heading', { level: 1 });
        expect(h1).toHaveAttribute('title', (ticket as { title: string }).title);
        expect(h1).toHaveClass('ah-title');
    });

    it('Selesaikan, Batalkan/Teruskan (class td-act-wide) dan menu "..." tersedia', () => {
        renderHeader();
        expect(screen.getByRole('button', { name: /Selesaikan/ })).not.toHaveClass('td-act-wide');
        expect(screen.getByRole('button', { name: 'Aksi lainnya' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Batalkan/ })).toHaveClass('td-act-wide');
    });

    it('header memulai dengan data-ovf', () => {
        const { container } = renderHeader();
        expect(container.querySelector('header.ah')).toHaveAttribute('data-ovf');
    });

    it('menu "..." tidak memuat Catatan Internal (selalu tampil sebagai tombol sendiri)', () => {
        renderHeader({ notesAction: <button type="button" className="td-notes-btn">Catatan</button> });
        expect(screen.getByRole('button', { name: 'Catatan' })).not.toHaveClass('td-act-wide');
        expect(screen.queryByText('Catatan Internal')).not.toBeInTheDocument();
    });
});

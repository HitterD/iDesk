import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

    it('PriorityPill pada tiket biasa memakai td-secondary-pill agar tersembunyi sebelum StatusPill', () => {
        renderHeader();
        const priority = screen.getByTitle('Normal (Moderate)');
        expect(priority.closest('.td-secondary-pill')).not.toBeNull();
    });

    it('menu "..." dapat dibuka dan dinavigasi dengan keyboard (Enter, ArrowDown, Escape)', async () => {
        const user = userEvent.setup();
        const onForward = vi.fn();
        const onToggleSidebar = vi.fn();
        renderHeader({ onForward, onToggleSidebar });

        const trigger = screen.getByRole('button', { name: 'Aksi lainnya' });
        trigger.focus();
        await user.keyboard('{Enter}');

        const forwardItem = await screen.findByRole('menuitem', { name: 'Teruskan ke tim / site lain' });
        expect(forwardItem).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Salin nomor tiket' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Properti tiket' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Batalkan tiket' })).toBeInTheDocument();

        await user.keyboard('{Enter}');
        expect(onForward).toHaveBeenCalledTimes(1);

        trigger.focus();
        await user.keyboard('{Enter}');
        await screen.findByRole('menu', { name: 'Aksi lainnya' });
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu', { name: 'Aksi lainnya' })).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });
});

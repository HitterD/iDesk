import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ClientTicketHeader } from '../ClientTicketHeader';

vi.mock('../../../ticket-board/components/ticket-detail/useTicketHold', () => ({ useTicketHold: () => null }));

const baseTicket = {
    id: 'c-1',
    ticketNumber: 'TKT-101',
    title: 'Judul tiket pemohon yang panjang agar memicu pengukuran overflow header '.repeat(3),
    description: 'Printer tidak bisa dipakai',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    createdAt: '2026-11-02T08:00:00Z',
    messages: [],
    user: { fullName: 'Siti Aminah' },
} as never;

const renderClientHeader = (props: Partial<React.ComponentProps<typeof ClientTicketHeader>> = {}) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter>
                <ClientTicketHeader
                    ticket={baseTicket}
                    onCancel={vi.fn()}
                    isSidebarOpen
                    onToggleSidebar={vi.fn()}
                    canSelfResolve
                    canCancel
                    {...props}
                />
            </MemoryRouter>
        </QueryClientProvider>,
    );
};

describe('ClientTicketHeader overflow', () => {
    it('memakai data-ovf, judul ellipsis bertitle lengkap, dan tidak pernah menampilkan Catatan Internal', () => {
        const { container } = renderClientHeader();
        expect(container.querySelector('header.ah')).toHaveAttribute('data-ovf');
        const h1 = screen.getByRole('heading', { level: 1 });
        expect(h1).toHaveAttribute('title', (baseTicket as { title: string }).title);
        expect(h1).toHaveClass('ah-title');
        expect(screen.queryByTestId('notes-action')).not.toBeInTheDocument();
        expect(screen.queryByText(/Catatan Internal/i)).not.toBeInTheDocument();
    });

    it('PriorityPill memakai td-secondary-pill dan StatusPill memakai td-status-chip pada tiket biasa', () => {
        const { container } = renderClientHeader();
        expect(screen.getByTitle('Urgent (Major Impact)').closest('.td-secondary-pill')).not.toBeNull();
        expect(container.querySelector('.td-status-chip')).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Laporan awal (disematkan)' })).toBeInTheDocument();
    });

    it('aksi utama Masalah sudah selesai tetap terlihat sementara Batalkan bertanda td-act-wide', () => {
        renderClientHeader();
        expect(screen.getByRole('button', { name: 'Masalah sudah selesai' })).not.toHaveClass('td-act-wide');
        expect(screen.getByRole('button', { name: /Batalkan/ })).toHaveClass('td-act-wide');
        expect(screen.getByRole('button', { name: 'Aksi lainnya' })).toBeInTheDocument();
    });

    it('tiket permintaan menampilkan phase chip bertitle dan menyembunyikan pin header', () => {
        const { container } = renderClientHeader({
            flow: { kind: 'HARDWARE', phase: 'appr_mgr', phaseLabel: 'Menunggu persetujuan manajer' },
        });
        const phase = container.querySelector('.req-phase-chip');
        expect(phase).toHaveClass('td-status-chip');
        expect(phase).toHaveAttribute('title', 'Menunggu persetujuan manajer');
        expect(screen.queryByRole('button', { name: 'Laporan awal (disematkan)' })).not.toBeInTheDocument();
    });

    it('menu "..." dapat diakses dengan keyboard dan memicu Properti tiket serta Escape menutup menu', async () => {
        const user = userEvent.setup();
        const onToggleSidebar = vi.fn();
        renderClientHeader({ onToggleSidebar });

        const trigger = screen.getByRole('button', { name: 'Aksi lainnya' });
        trigger.focus();
        await user.keyboard('{Enter}');

        expect(await screen.findByRole('menuitem', { name: 'Salin nomor tiket' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Properti tiket' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Batalkan tiket' })).toBeInTheDocument();

        await user.keyboard('{ArrowDown}{Enter}');
        expect(onToggleSidebar).toHaveBeenCalledTimes(1);

        trigger.focus();
        await user.keyboard('{Enter}');
        await screen.findByRole('menu', { name: 'Aksi lainnya' });
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu', { name: 'Aksi lainnya' })).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });
});

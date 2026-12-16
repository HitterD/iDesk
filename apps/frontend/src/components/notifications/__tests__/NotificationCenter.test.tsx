import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../BrowserNotificationStatus', () => ({
    BrowserNotificationStatus: ({ variant }: { variant?: string }) => <span data-testid={`push-${variant}`} />,
}));
const now = new Date().toISOString();
const base = {
    activeTab: 'all', setActiveTab: vi.fn(), readFilter: 'all', setReadFilter: vi.fn(), searchQuery: '', setSearchQuery: vi.fn(),
    isSelectionMode: false, setIsSelectionMode: vi.fn(), selectedIds: new Set<string>(), currentPage: 1, setCurrentPage: vi.fn(), pageSize: 20,
    soundEnabled: true, total: 2, isLoading: false, isFetching: false,
    notifications: [
        { id: 'n1', type: 'SLA_BREACHED', category: 'CATEGORY_TICKET', title: 'SLA terlewati', message: '#181026 · Blocker', isRead: false, requiresAcknowledge: true, createdAt: now },
        { id: 'n2', type: 'ZOOM_BOOKING_REMINDER', category: 'CATEGORY_ZOOM', title: 'Meeting dimulai', message: 'Zoom 3', isRead: true, createdAt: now },
    ],
    visibleNotifications: [] as Array<Record<string, unknown>>,
    categoryCounts: { CATEGORY_TICKET: 1, CATEGORY_RENEWAL: 0, CATEGORY_HARDWARE: 0, CATEGORY_ZOOM: 0, CATEGORY_EFORM: 0 },
    totalCategoryCounts: { CATEGORY_TICKET: 4, CATEGORY_RENEWAL: 0, CATEGORY_HARDWARE: 0, CATEGORY_ZOOM: 2, CATEGORY_EFORM: 0 },
    markAllAsReadMutation: { mutate: vi.fn(), isPending: false },
    handleToggleSelect: vi.fn(), handleSelectAll: vi.fn(), handleBulkDelete: vi.fn(), handleBulkMarkAsRead: vi.fn(),
    handleMarkAsRead: vi.fn(), handleDelete: vi.fn(), toggleSound: vi.fn(), handleViewDetails: vi.fn(),
    unacknowledgedCriticalCount: 1, handleAcknowledge: vi.fn(), isAcknowledgePending: false,
};
base.visibleNotifications = base.notifications.map(n => ({ ...n, groupIds: [n.id], unreadIds: n.isRead ? [] : [n.id] }));
let state = { ...base };
vi.mock('../../../features/notifications/hooks/useNotificationCenter', () => ({ useNotificationCenter: () => state }));

const { NotificationCenter } = await import('../NotificationCenter');
const renderIt = () => render(<MemoryRouter><NotificationCenter /></MemoryRouter>);

describe('NotificationCenter (round-2 layout)', () => {
    beforeEach(() => { state = { ...base, selectedIds: new Set() }; vi.clearAllMocks(); });

    it('shows the category nav with unread / total, critical banner and the day group with its count', async () => {
        renderIt();
        expect(screen.getByRole('heading', { level: 1, name: 'Notification Center' })).toBeInTheDocument();
        const nav = screen.getByRole('navigation', { name: 'Kategori notifikasi' });
        const tickets = within(nav).getByRole('button', { name: 'Tiket: 1 belum dibaca dari 4' });
        expect(within(nav).getByRole('button', { name: 'Semua: 1 belum dibaca dari 6' })).toHaveAttribute('aria-current', 'true');
        await userEvent.click(tickets);
        expect(base.setActiveTab).toHaveBeenCalledWith('tickets');
        expect(nav).toHaveTextContent('1 belum dibaca di semua kategori');
        expect(screen.getByRole('alert')).toHaveTextContent('1 notifikasi kritis belum dikonfirmasi');
        expect(screen.getByText('Hari ini')).toBeInTheDocument();
        expect(screen.getByText('2 notifikasi')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Buka Zoom' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Riwayat Notifikasi/ })).toHaveAttribute('href', '/notifications/history');
    });

    it('row actions are siblings of the open button and call the real handlers', async () => {
        renderIt();
        const row = screen.getByText('SLA terlewati').closest('.mg-notif') as HTMLElement;
        const open = within(row).getByRole('button', { name: /SLA terlewati/ });
        expect(within(open).queryByRole('button')).toBeNull();
        await userEvent.click(within(row).getByRole('button', { name: 'Tandai dibaca' }));
        expect(base.handleMarkAsRead).toHaveBeenCalledWith('n1', expect.anything());
        await userEvent.click(within(row).getByRole('button', { name: 'Acknowledge' }));
        expect(base.handleAcknowledge).toHaveBeenCalledWith('n1');
        await userEvent.click(open);
        expect(base.handleViewDetails).toHaveBeenCalled();
    });

    it('selection mode shows checkboxes and the bulk bar', async () => {
        state = { ...base, isSelectionMode: true, selectedIds: new Set(['n2']) };
        renderIt();
        expect(screen.getAllByRole('checkbox')).toHaveLength(2);
        const bar = screen.getByRole('toolbar', { name: 'Aksi notifikasi terpilih' });
        expect(bar).toHaveTextContent('1 dipilih');
        await userEvent.click(within(bar).getByRole('button', { name: /Hapus/ }));
        expect(base.handleBulkDelete).toHaveBeenCalled();
    });

    it('has no SJA Desktop Notifier; browser status sits in the header as a pill, problems as a banner', () => {
        renderIt();
        expect(screen.queryByText(/SJA Desktop Notifier/)).not.toBeInTheDocument();
        expect(screen.getByTestId('push-pill')).toBeInTheDocument();
        expect(screen.getByTestId('push-problems')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Tandai semua dibaca/ })).toHaveClass('is-primary');
    });

    it('shows one row for several notifications about the same ticket, with how many are folded in', () => {
        const reply = { id: 'r1', type: 'TICKET_REPLY', category: 'CATEGORY_TICKET', title: '[#GEN-1] 2 pesan baru', message: 'Sari: "ok"', ticketId: 't-1', isRead: false, createdAt: now };
        state = { ...base, visibleNotifications: [{ ...reply, groupIds: ['r1', 'r0', 'r-1'], unreadIds: ['r1'] }] };
        renderIt();
        // The ticket number in the title becomes a chip; the rest stays the title.
        expect(screen.getAllByText('2 pesan baru')).toHaveLength(1);
        expect(screen.getByText('GEN-1', { selector: '.nc-tno' })).toBeInTheDocument();
        expect(screen.getByText('+2 sebelumnya')).toBeInTheDocument();
        expect(screen.getByText('2 pesan baru').closest('.nc-row')).toHaveClass('is-stacked');
    });

    it('when everything is read, offers to show all', async () => {
        state = { ...base, readFilter: 'unread', visibleNotifications: [] };
        renderIt();
        expect(screen.getByText('Semua sudah dibaca')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Lihat semua' }));
        expect(base.setReadFilter).toHaveBeenCalledWith('all');
    });
});

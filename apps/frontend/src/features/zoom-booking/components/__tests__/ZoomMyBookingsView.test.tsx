import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ZoomMyBookingsView } from '../ZoomMyBookingsView';
import { format, addDays } from 'date-fns';

const mockBookings = [
    {
        id: 'b-past-1',
        title: 'Past Meeting July',
        bookingDate: '2026-07-31T00:00:00.000Z',
        startTime: '10:00',
        endTime: '11:00',
        status: 'confirmed',
        bookedByUserId: 'user-1',
        meeting: { joinUrl: 'https://zoom.us/j/past', recordingUrl: 'https://zoom.us/rec/past-recording', recordingDuration: 45 },
        zoomAccount: { name: 'Zoom Admin 1', colorHex: '#3b82f6' },
    },
    {
        id: 'b-today-1',
        title: 'Today Meeting Important',
        bookingDate: format(new Date(), 'yyyy-MM-dd'),
        startTime: '14:00',
        endTime: '15:00',
        status: 'confirmed',
        bookedByUserId: 'user-1',
        meeting: { joinUrl: 'https://zoom.us/j/today' },
        zoomAccount: { name: 'Zoom Admin 2', colorHex: '#10b981' },
    },
    {
        id: 'b-future-1',
        title: 'Next Week Meeting',
        bookingDate: format(addDays(new Date(), 7), 'yyyy-MM-dd'),
        startTime: '09:00',
        endTime: '10:00',
        status: 'confirmed',
        bookedByUserId: 'user-1',
        meeting: { joinUrl: 'https://zoom.us/j/future' },
        zoomAccount: { name: 'Zoom Admin 3', colorHex: '#8b5cf6' },
    },
];

vi.mock('../../hooks', () => ({
    useMyBookings: () => ({
        data: mockBookings,
        isLoading: false,
    }),
    useCancelOwnBooking: () => ({
        mutateAsync: vi.fn(),
        isPending: false,
    }),
    useCancelBooking: () => ({
        mutateAsync: vi.fn(),
        isPending: false,
    }),
    useRescheduleOwnBooking: () => ({
        mutateAsync: vi.fn(),
        isPending: false,
    }),
    useZoomAccounts: () => ({
        data: [
            { id: 'acc-1', name: 'Zoom Admin 1', email: 'zoom1@example.com', displayOrder: 1, colorHex: '#3b82f6', isActive: true },
            { id: 'acc-2', name: 'Zoom Admin 2', email: 'zoom2@example.com', displayOrder: 2, colorHex: '#10b981', isActive: true },
        ],
        isLoading: false,
    }),
    useZoomMergedCalendar: () => ({
        data: [],
        isLoading: false,
    }),
    useSyncRecording: () => ({
        mutate: vi.fn(),
        isPending: false,
    }),
    usePublicZoomSettings: () => ({
        data: { slotStartTime: '07:00', slotEndTime: '18:00', slotIntervalMinutes: 30, workingDays: [1, 2, 3, 4, 5] },
    }),
}));

vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({
        user: { id: 'user-1', role: 'EMPLOYEE' },
    }),
}));

function renderWithClient(ui: React.ReactElement) {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('ZoomMyBookingsView', () => {
    it('defaults to Kalender Saya and names the tabs for what they hold', () => {
        renderWithClient(<ZoomMyBookingsView onPickSlot={vi.fn()} />);

        expect(screen.getByRole('tab', { name: /Kalender Saya/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: /Jam Kosong/i })).toBeInTheDocument();
        // The badge counts upcoming meetings only (today and next week), not the past one.
        expect(screen.getByRole('tab', { name: /Bookingan Saya/i })).toHaveTextContent('2');
        expect(screen.queryByRole('tab', { name: /Matrix Semua Akun/i })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Bulan Berikutnya/i })).toBeInTheDocument();
    });

    it('leaves Jam Kosong out when nothing can take a picked hour', () => {
        renderWithClient(<ZoomMyBookingsView />);
        expect(screen.queryByRole('tab', { name: /Jam Kosong/i })).not.toBeInTheDocument();
    });

    it('allows toggling between Calendar and List view', () => {
        renderWithClient(<ZoomMyBookingsView />);

        // Switch to List view
        fireEvent.click(screen.getByRole('tab', { name: /Bookingan Saya/i }));

        // Now tabs and search should appear
        expect(screen.getByRole('button', { name: /^Mendatang/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Semua/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Selesai/i })).toBeInTheDocument();
        expect(screen.getByPlaceholderText(/Cari judul, akun Zoom/i)).toBeInTheDocument();
    });

    it('opens Jam Kosong and hands a picked hour to the form', async () => {
        const onPickSlot = vi.fn();
        renderWithClient(<ZoomMyBookingsView onPickSlot={onPickSlot} />);

        fireEvent.click(screen.getByRole('tab', { name: /Jam Kosong/i }));
        expect(screen.getByRole('button', { name: /Minggu berikutnya/i })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Minggu berikutnya/i }));
        const open = (await screen.findAllByRole('button', { name: /akun kosong/i })).filter((b) => !(b as HTMLButtonElement).disabled);
        fireEvent.click(open[0]);
        expect(onPickSlot).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), '07:00');
    });

    it('shows count badges on tabs in list mode', () => {
        renderWithClient(<ZoomMyBookingsView defaultViewMode="list" />);

        // Mendatang tab should show count 2
        expect(screen.getByRole('button', { name: /^Mendatang\s*2/i })).toBeInTheDocument();
        // Semua tab should show count 3
        expect(screen.getByRole('button', { name: /^Semua\s*3/i })).toBeInTheDocument();
        // Selesai tab should show count 1
        expect(screen.getByRole('button', { name: /^Selesai\s*1/i })).toBeInTheDocument();
    });

    it('switches to Semua tab and renders newest date first (DESC) in list mode', () => {
        renderWithClient(<ZoomMyBookingsView defaultViewMode="list" />);

        fireEvent.click(screen.getByRole('button', { name: /^Semua/i }));

        // All titles should be in the document
        expect(screen.getByText('Next Week Meeting')).toBeInTheDocument();
        expect(screen.getByText('Today Meeting Important')).toBeInTheDocument();
        expect(screen.getByText('Past Meeting July')).toBeInTheDocument();

        // Check relative positioning: Next Week or Today should appear before Past Meeting July
        const allHeadings = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
        expect(allHeadings.indexOf('Past Meeting July')).toBe(2); // Past is at bottom
    });

    it('filters meetings when search query is entered and allows clearing in list mode', () => {
        renderWithClient(<ZoomMyBookingsView defaultViewMode="list" />);

        const searchInput = screen.getByPlaceholderText(/Cari judul, akun Zoom/i);
        fireEvent.change(searchInput, { target: { value: 'Next Week' } });

        expect(screen.getByText('Next Week Meeting')).toBeInTheDocument();
        expect(screen.queryByText('Today Meeting Important')).not.toBeInTheDocument();

        const clearBtn = screen.getByTitle('Hapus pencarian');
        fireEvent.click(clearBtn);

        expect(screen.getByText('Today Meeting Important')).toBeInTheDocument();
    });

    it('does not render duplicate view switcher when hideViewSwitcher is true', () => {
        renderWithClient(<ZoomMyBookingsView hideViewSwitcher={true} defaultViewMode="list" />);
        expect(screen.queryByRole('button', { name: /^Kalender$/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Matrix Semua Akun$/i })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Mendatang/i })).toBeInTheDocument();
        expect(screen.getByPlaceholderText(/Cari judul, akun Zoom/i)).toBeInTheDocument();
    });

    it('allows toggling between Kalender Saya and Daftar Booking when hideViewSwitcher is true', () => {
        renderWithClient(<ZoomMyBookingsView hideViewSwitcher={true} defaultViewMode="calendar" />);
        expect(screen.getByRole('button', { name: /Kalender Saya/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Daftar Booking/i })).toBeInTheDocument();

        // In calendar mode, month title or meeting count badge should be visible
        expect(screen.getByText(/meeting mendatang/i)).toBeInTheDocument();

        // Switch to Daftar Booking
        fireEvent.click(screen.getByRole('button', { name: /Daftar Booking/i }));
        expect(screen.getByRole('button', { name: /^Mendatang/i })).toBeInTheDocument();
        expect(screen.getByPlaceholderText(/Cari judul, akun Zoom/i)).toBeInTheDocument();

        // Switch back to Kalender Saya
        fireEvent.click(screen.getByRole('button', { name: /Kalender Saya/i }));
        expect(screen.getByText(/meeting mendatang/i)).toBeInTheDocument();
    });

    it('shows Ada Rekaman tab with correct count and renders direct recording action buttons', () => {
        renderWithClient(<ZoomMyBookingsView defaultViewMode="list" />);

        // Tab Ada Rekaman should show count 1
        expect(screen.getByRole('button', { name: /Ada Rekaman\s*1/i })).toBeInTheDocument();

        // Switch to Ada Rekaman tab
        fireEvent.click(screen.getByRole('button', { name: /Ada Rekaman/i }));

        // Should display the past meeting with recording
        expect(screen.getByText('Past Meeting July')).toBeInTheDocument();
        expect(screen.getByText(/Rekaman Siap • 45m/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Tonton Rekaman/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Salin Link/i })).toBeInTheDocument();
    });
});

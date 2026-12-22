import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ZoomCalendarPage } from '../ZoomCalendarPage';

const renderPage = (url = '/zoom-calendar') => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>
                <ZoomCalendarPage />
            </MemoryRouter>
        </QueryClientProvider>,
    );
};

const busyDay = (date: string, bookings: Array<{ id: string; account: string; start: string; end: string; mine?: boolean }>) => ({
    date,
    dayOfWeek: 4,
    isWorkingDay: true,
    isBlocked: false,
    slots: [{
        time: '08:00',
        endTime: '18:00',
        status: 'BOOKED',
        isMyBooking: false,
        bookings: bookings.map((b) => ({
            id: b.id,
            title: `Rapat ${b.id}`,
            bookedBy: b.mine ? 'Saya' : 'Rina',
            startTime: b.start,
            endTime: b.end,
            durationMinutes: 60,
            zoomAccountId: b.account,
            accountColorHex: '#3b82f6',
            isExternal: false,
        })),
    }],
});

const mocks = vi.hoisted(() => ({
    hasAccess: true,
    view: 'matrix' as 'matrix' | 'my-bookings',
    range: 'day' as 'day' | 'week' | 'month',
    openDay: vi.fn(),
    navigateToDate: vi.fn(),
    merged: [] as unknown[],
    mergedCalls: [] as Array<[string | undefined, string | undefined]>,
}));

vi.mock('@/hooks/usePermissions', () => ({
    useHasPageAccess: () => ({ hasAccess: mocks.hasAccess }),
}));

vi.mock('../../hooks', async () => {
    const actual = await vi.importActual<typeof import('../../hooks')>('../../hooks');

    return {
        ...actual,
        useMyUpcomingBookings: () => ({ data: [] }),
        useZoomAccounts: () => ({
            data: [
                { id: 'zoom-1', name: 'Zoom Utama', email: 'zoom@example.com', colorHex: '#3b82f6', isActive: true },
                { id: 'zoom-2', name: 'Zoom Cadangan', email: 'zoom2@example.com', colorHex: '#10b981', isActive: true },
            ],
            isLoading: false,
        }),
        useZoomMergedCalendar: (start: string | undefined, end: string | undefined) => {
            mocks.mergedCalls.push([start, end]);
            return { data: start ? mocks.merged : undefined, isLoading: false };
        },
        useZoomSocket: () => ({ isConnected: true, subscribeToAccount: vi.fn(), unsubscribeFromAccount: vi.fn() }),
        usePublicZoomSettings: () => ({
            data: { slotStartTime: '08:00', slotEndTime: '18:00', slotIntervalMinutes: 30, workingDays: [1, 2, 3, 4, 5] },
        }),
        useCalendarView: () => ({
            view: mocks.view,
            range: mocks.range,
            currentDate: new Date('2026-06-18T09:00:00'),
            dateRange: { start: '2026-06-15', end: '2026-06-21' },
            setView: vi.fn(),
            setRange: vi.fn(),
            navigatePrev: vi.fn(),
            navigateNext: vi.fn(),
            navigateToDate: mocks.navigateToDate,
            navigateToToday: vi.fn(),
            openDay: mocks.openDay,
        }),
    };
});

vi.mock('../../components/ZoomBookingModal', () => ({
    ZoomBookingModal: ({ open, mode, zoomAccountId, preselectedDate, preselectedTime, preselectedDuration, bookingId }: {
        open: boolean;
        mode: string;
        zoomAccountId?: string;
        preselectedDate?: string;
        preselectedTime?: string;
        preselectedDuration?: number;
        bookingId?: string;
    }) => open ? (
        <div data-testid="zoom-booking-modal">
            {mode}:{zoomAccountId}:{preselectedDate}:{preselectedTime}:{preselectedDuration}:{bookingId}
        </div>
    ) : null,
}));

describe('ZoomCalendarPage', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-06-18T09:10:00'));
        mocks.hasAccess = true;
        mocks.view = 'matrix';
        mocks.range = 'day';
        mocks.openDay = vi.fn();
        mocks.navigateToDate = vi.fn();
        mocks.merged = [];
        mocks.mergedCalls = [];
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('loads the week around the picked day once, for every account', () => {
        renderPage();
        expect(mocks.mergedCalls).toContainEqual(['2026-06-15', '2026-06-21']);
        expect(screen.getByTestId('timeline-row-zoom-1')).toBeInTheDocument();
        expect(screen.getByTestId('timeline-row-zoom-2')).toBeInTheDocument();
    });

    it('labels one column per hour of the working hours', () => {
        renderPage();
        const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
        expect(headers).toEqual(['Akun', '08.00', '09.00', '10.00', '11.00', '12.00', '13.00', '14.00', '15.00', '16.00', '17.00']);
    });

    it('writes the time range inside each meeting block', () => {
        mocks.merged = [busyDay('2026-06-18', [{ id: 'b1', account: 'zoom-1', start: '09:00', end: '10:30' }])];
        renderPage();
        expect(screen.getByTestId('timeline-block')).toHaveTextContent('09.00–10.30');
        expect(screen.getByTestId('timeline-block')).toHaveTextContent('Rapat b1');
    });

    it('books the half hour under a click on an empty part of a row', async () => {
        renderPage();
        const track = screen.getByTestId('timeline-track-zoom-2');
        track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 50, right: 1000, bottom: 50, x: 0, y: 0, toJSON: () => ({}) });
        // 08.00 to 18.00 over 1000px: 450px is 12.30.
        fireEvent.click(track, { clientX: 460 });
        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^booking:zoom-2:2026-06-18:12:30:/);
    });

    it('shows the working days of the week in the date strip and switches day on click', async () => {
        const user = userEvent.setup();
        renderPage();
        const strip = screen.getByRole('toolbar', { name: 'Pilih hari' });
        expect(within(strip).getAllByRole('button')).toHaveLength(5);
        await user.click(within(strip).getByRole('button', { name: /jumat, 19 juni/i }));
        expect(mocks.navigateToDate).toHaveBeenCalledWith(new Date(2026, 5, 19));
    });

    it('week view sums each account per day; a busy cell opens a card with free hours to book', async () => {
        mocks.range = 'week';
        mocks.merged = [busyDay('2026-06-18', [
            { id: 'b1', account: 'zoom-1', start: '09:00', end: '10:00' },
            { id: 'b2', account: 'zoom-1', start: '13:00', end: '14:30' },
        ])];
        const user = userEvent.setup();
        renderPage();
        const cell = screen.getByTestId('occupancy-zoom-1-2026-06-18');
        expect(cell).toHaveTextContent('2');
        expect(cell).toHaveTextContent('2 jam 30 menit');
        await user.click(cell);
        const card = screen.getByRole('dialog');
        expect(mocks.openDay).not.toHaveBeenCalled();
        expect(card).toHaveTextContent('2 meeting');
        // Now is 09.10, so the free hours start at 10.00 (after b1) and 14.30 (after b2).
        await user.click(within(card).getByRole('button', { name: /mulai 10\.00/ }));
        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^booking:zoom-1:2026-06-18:10:00:60:/);
    });

    it('the cell card links to the hour view of that day', async () => {
        mocks.range = 'week';
        mocks.merged = [busyDay('2026-06-18', [{ id: 'b1', account: 'zoom-1', start: '09:00', end: '10:00' }])];
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByTestId('occupancy-zoom-1-2026-06-18'));
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /lihat jadwal per jam/i }));
        expect(mocks.openDay).toHaveBeenCalledWith(new Date(2026, 5, 18));
    });

    it('an empty week cell books that account and day straight away', async () => {
        mocks.range = 'week';
        mocks.merged = [busyDay('2026-06-18', [])];
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByTestId('occupancy-zoom-2-2026-06-19'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^booking:zoom-2:2026-06-19:08:00:60:/);
    });

    it('Book Meeting opens the form on the first account free at the next slot', async () => {
        mocks.merged = [busyDay('2026-06-18', [{ id: 'b1', account: 'zoom-1', start: '09:00', end: '10:30' }])];
        const user = userEvent.setup();
        renderPage();

        await user.click(screen.getByRole('button', { name: /book meeting/i }));

        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^booking:zoom-2:2026-06-18:09:30:/);
    });

    it('opens the booking detail when a meeting block is clicked', async () => {
        mocks.merged = [busyDay('2026-06-18', [{ id: 'b7', account: 'zoom-2', start: '13:00', end: '14:00', mine: true }])];
        const user = userEvent.setup();
        renderPage();

        await user.click(screen.getByTestId('timeline-block'));

        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^detail:.*:b7$/);
    });

    it('hides Book Meeting button when user lacks booking permission', () => {
        mocks.hasAccess = false;
        renderPage();
        expect(screen.queryByRole('button', { name: /book meeting/i })).not.toBeInTheDocument();
    });

    it('opens the booking detail from a ?booking= deep link (e.g. iPop calendar)', () => {
        renderPage('/zoom-calendar?booking=b-42');
        expect(screen.getByTestId('zoom-booking-modal')).toHaveTextContent(/^detail:.*:b-42$/);
    });

    it('shows the Zoom settings button only to ADMIN', async () => {
        const { useAuth } = await import('@/stores/useAuth');
        useAuth.setState({ user: { id: 'u', fullName: 'Agent', role: 'AGENT' } as never });
        const { unmount } = renderPage();
        expect(screen.queryByRole('button', { name: 'Pengaturan Zoom' })).not.toBeInTheDocument();
        unmount();

        useAuth.setState({ user: { id: 'a', fullName: 'Admin', role: 'ADMIN' } as never });
        renderPage();
        expect(screen.getByRole('button', { name: 'Pengaturan Zoom' })).toBeInTheDocument();
    });
});

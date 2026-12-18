import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ZoomAccount } from '../../types';
import { ZoomFreeAccountsPanel, defaultFreeSlot } from '../ZoomFreeAccountsPanel';

const merged = vi.hoisted(() => ({ data: [] as unknown[] }));

vi.mock('../../hooks', () => ({
    useZoomMergedCalendar: () => ({ data: merged.data, isLoading: false }),
}));

const accounts = [
    { id: 'z1', name: 'Zoom Admin 1', colorHex: '#111' },
    { id: 'z2', name: 'Zoom Admin 2', colorHex: '#222' },
] as ZoomAccount[];

const now = new Date(2026, 5, 18, 9, 10);
const window = { start: 480, end: 1080 };

describe('defaultFreeSlot', () => {
    it('starts at the next slot today, or tomorrow morning after closing', () => {
        expect(defaultFreeSlot(now, window, 30)).toEqual({ date: '2026-06-18', minute: 570 });
        expect(defaultFreeSlot(new Date(2026, 5, 18, 17, 45), window, 30)).toEqual({ date: '2026-06-19', minute: 480 });
    });
});

describe('ZoomFreeAccountsPanel', () => {
    it('lists the accounts free at the next slot and books the picked one with the chosen length', async () => {
        merged.data = [{
            date: '2026-06-18', dayOfWeek: 4, isWorkingDay: true, isBlocked: false,
            slots: [{ time: '09:00', endTime: '10:00', status: 'BOOKED', isMyBooking: false, bookings: [
                { id: 'a', title: 'Weekly sales', bookedBy: 'Rina', startTime: '09:00', endTime: '10:30', durationMinutes: 90, zoomAccountId: 'z1', accountColorHex: '#111', isExternal: false },
            ] }],
        }];
        const onBook = vi.fn();
        const user = userEvent.setup();
        render(<ZoomFreeAccountsPanel accounts={accounts} bookingWindow={window} step={30} now={now} canBook onBook={onBook} />);

        expect(screen.getByText('1 dari 2 akun kosong')).toBeInTheDocument();
        expect(screen.getByText(/kosong sampai tutup/i)).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /book/i }));
        expect(onBook).toHaveBeenCalledWith('z2', '2026-06-18', '09:30', 60);

        await user.click(screen.getByRole('button', { name: /1 akun terpakai/i }));
        expect(screen.getByText(/terpakai sampai 10\.30/i)).toBeInTheDocument();
    });

    it('explains a blocked date instead of listing accounts', () => {
        merged.data = [{ date: '2026-06-18', dayOfWeek: 4, isWorkingDay: true, isBlocked: true, slots: [] }];
        render(<ZoomFreeAccountsPanel accounts={accounts} bookingWindow={window} step={30} now={now} canBook onBook={vi.fn()} />);
        expect(screen.getByText(/diblokir/i)).toBeInTheDocument();
    });
});

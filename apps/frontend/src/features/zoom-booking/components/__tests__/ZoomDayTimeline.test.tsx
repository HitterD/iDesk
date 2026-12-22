import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { MergedCalendarDay } from '../../hooks/useZoomBooking';
import type { ZoomAccount } from '../../types';
import { indexMergedDays } from '../../utils/scheduleMatrix';
import { ZoomDayTimeline } from '../ZoomDayTimeline';

const accounts = [{ id: 'z1', name: 'Zoom Admin 1', colorHex: '#3366ff' }] as ZoomAccount[];
const window = { start: 7 * 60, end: 18 * 60 };

const merged = (extra: Partial<MergedCalendarDay> = {}) => [{
    date: '2026-06-19', dayOfWeek: 5, isWorkingDay: true, isBlocked: false,
    slots: [{ time: '09:00', endTime: '10:00', status: 'BOOKED', isMyBooking: false, bookings: [
        { id: 'a', title: 'Weekly sales', bookedBy: 'Rina', startTime: '09:00', endTime: '10:30', durationMinutes: 90, zoomAccountId: 'z1', accountColorHex: '#3366ff', isExternal: false },
    ] }],
    ...extra,
}] as unknown as MergedCalendarDay[];

function renderTimeline(days = merged(), onBook = vi.fn()) {
    render(
        <ZoomDayTimeline date={new Date(2026, 5, 19)} index={indexMergedDays(days)} accounts={accounts}
            window={window} bookingWindow={window} step={30} now={new Date(2026, 5, 18, 9, 10)}
            canBook query="" onlyMine={false} onOpenBooking={vi.fn()} onBook={onBook} />,
    );
    return onBook;
}

describe('ZoomDayTimeline', () => {
    it('shows the full time range, title and booker when a block is hovered', () => {
        renderTimeline();
        const block = screen.getByTestId('timeline-block');
        fireEvent.mouseEnter(block);
        const tip = screen.getByRole('tooltip');
        expect(tip).toHaveTextContent('09.00–10.30');
        expect(tip).toHaveTextContent('Weekly sales');
        expect(tip).toHaveTextContent('Rina');
        fireEvent.mouseLeave(block);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('books the first free half hour with Enter on a row', () => {
        const onBook = renderTimeline();
        fireEvent.keyDown(screen.getByTestId('timeline-track-z1'), { key: 'Enter' });
        expect(onBook).toHaveBeenCalledWith('z1', '2026-06-19', '07:00', 60);
    });

    it('explains a blocked date and does not book', () => {
        const onBook = renderTimeline(merged({ isBlocked: true }));
        expect(screen.getByRole('status')).toHaveTextContent(/diblokir/i);
        fireEvent.keyDown(screen.getByTestId('timeline-track-z1'), { key: 'Enter' });
        expect(onBook).not.toHaveBeenCalled();
    });
});

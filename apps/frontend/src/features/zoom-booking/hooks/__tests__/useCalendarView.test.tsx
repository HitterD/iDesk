import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useCalendarView } from '../useCalendarView';

const wrapperAt = (url: string) => ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
);

const useViewAndSearch = () => ({ state: useCalendarView(), search: useLocation().search });

describe('useCalendarView', () => {
    beforeEach(() => localStorage.clear());

    it('opens the day view by default', () => {
        const { result } = renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar') });
        expect(result.current.view).toBe('matrix');
        expect(result.current.range).toBe('day');
    });

    it('loads the whole week around the picked day for the date strip', () => {
        const { result } = renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar?date=2026-06-18') });
        expect(result.current.dateRange).toEqual({ start: '2026-06-15', end: '2026-06-21' });
    });

    it('covers the whole month for the month range', () => {
        const { result } = renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar?range=month&date=2026-06-18') });
        expect(result.current.dateRange).toEqual({ start: '2026-06-01', end: '2026-06-30' });
    });

    it('moves one day at a time in the day view and a week at a time in the week view', () => {
        const day = renderHook(useViewAndSearch, { wrapper: wrapperAt('/zoom-calendar?date=2026-06-21') });
        act(() => day.result.current.state.navigateNext());
        expect(day.result.current.search).toContain('date=2026-06-22');
        expect(day.result.current.state.dateRange.start).toBe('2026-06-22');

        const week = renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar?range=week&date=2026-06-18') });
        act(() => week.result.current.navigatePrev());
        expect(week.result.current.dateRange.start).toBe('2026-06-08');
    });

    it('rewrites old day, week and month links to the matching range on the same date', () => {
        for (const old of ['day', 'week', 'month'] as const) {
            const { result } = renderHook(useViewAndSearch, { wrapper: wrapperAt(`/zoom-calendar?view=${old}&date=2026-03-04&account=zoom-3`) });
            expect(result.current.state.view).toBe('matrix');
            expect(result.current.state.range).toBe(old);
            expect(result.current.search).toContain('view=matrix');
            expect(result.current.search).toContain('date=2026-03-04');
            expect(result.current.search).not.toContain('account=');
        }
    });

    it('forgets the account the removed single-account mode stored', () => {
        localStorage.setItem('zoom-calendar-account', 'acc-stored');
        renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar') });
        expect(localStorage.getItem('zoom-calendar-account')).toBeNull();
    });

    it('keeps the Bookingan Saya tab', () => {
        const { result } = renderHook(() => useCalendarView(), { wrapper: wrapperAt('/zoom-calendar?view=my-bookings') });
        expect(result.current.view).toBe('my-bookings');
        act(() => result.current.setView('matrix'));
        expect(result.current.view).toBe('matrix');
    });
});

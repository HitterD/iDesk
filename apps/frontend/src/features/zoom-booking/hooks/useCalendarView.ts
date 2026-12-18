import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import {
    DEFAULT_MATRIX_RANGE,
    isMatrixRange,
    rangeQuery,
    shiftDate,
    type MatrixRange,
} from '../utils/scheduleMatrix';

/** The Zoom Calendar has one schedule view (all accounts) plus the user's own bookings. */
export type CalendarView = 'matrix' | 'my-bookings';

/** Views older links and bookmarks still carry; each opens the matching range of the schedule. */
const LEGACY_VIEWS: Record<string, MatrixRange> = { day: 'day', week: 'week', month: 'month' };
/** Account choice the removed single-account mode kept in localStorage. */
const LEGACY_ACCOUNT_STORAGE_KEY = 'zoom-calendar-account';
const DATE_PARAM_FORMAT = 'yyyy-MM-dd';

export interface CalendarViewState {
    view: CalendarView;
    range: MatrixRange;
    currentDate: Date;
    dateRange: { start: string; end: string };
    setView: (view: CalendarView) => void;
    setRange: (range: MatrixRange) => void;
    navigatePrev: () => void;
    navigateNext: () => void;
    navigateToDate: (date: Date) => void;
    navigateToToday: () => void;
    /** Hour view of one day, from the week or month summary or the date strip. */
    openDay: (date: Date) => void;
}

function parseDateParam(param: string | null): Date {
    if (!param) return new Date();
    // `yyyy-MM-dd` parses as UTC midnight; read it as a local date instead.
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(param);
    const parsed = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(param);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function parseView(param: string | null): CalendarView {
    return param === 'my-bookings' ? 'my-bookings' : 'matrix';
}

export function useCalendarView(): CalendarViewState {
    const [searchParams, setSearchParams] = useSearchParams();

    const rawView = searchParams.get('view');
    const rawRange = searchParams.get('range');
    const view = parseView(rawView);
    const range: MatrixRange = isMatrixRange(rawRange) ? rawRange : DEFAULT_MATRIX_RANGE;
    const dateParam = searchParams.get('date');
    const currentDate = useMemo(() => parseDateParam(dateParam), [dateParam]);

    const update = useCallback((patch: { view?: CalendarView; range?: MatrixRange; date?: Date }) => {
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            if (patch.view) next.set('view', patch.view);
            if (patch.range) next.set('range', patch.range);
            if (patch.date) next.set('date', format(patch.date, DATE_PARAM_FORMAT));
            next.delete('account');
            return next;
        }, { replace: true });
    }, [setSearchParams]);

    // Old links (?view=day|week|month, ?account=...) open the schedule on the same date and range.
    useEffect(() => {
        const legacyRange = rawView ? LEGACY_VIEWS[rawView] : undefined;
        if (legacyRange) update({ view: 'matrix', range: legacyRange });
        else if (searchParams.has('account')) update({ view: 'matrix' });
        if (typeof window !== 'undefined') window.localStorage.removeItem(LEGACY_ACCOUNT_STORAGE_KEY);
    }, [rawView, searchParams, update]);

    const setView = useCallback((v: CalendarView) => update({ view: v }), [update]);
    const setRange = useCallback((r: MatrixRange) => update({ view: 'matrix', range: r }), [update]);
    const navigatePrev = useCallback(() => {
        if (view === 'matrix') update({ date: shiftDate(range, currentDate, -1) });
    }, [view, range, currentDate, update]);
    const navigateNext = useCallback(() => {
        if (view === 'matrix') update({ date: shiftDate(range, currentDate, 1) });
    }, [view, range, currentDate, update]);
    const navigateToDate = useCallback((date: Date) => update({ date }), [update]);
    const navigateToToday = useCallback(() => update({ date: new Date() }), [update]);
    const openDay = useCallback((date: Date) => update({ view: 'matrix', range: 'day', date }), [update]);

    const dateRange = useMemo(() => rangeQuery(range, currentDate), [range, currentDate]);

    return {
        view,
        range,
        currentDate,
        dateRange,
        setView,
        setRange,
        navigatePrev,
        navigateNext,
        navigateToDate,
        navigateToToday,
        openDay,
    };
}

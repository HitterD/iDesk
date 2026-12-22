import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format, isSameDay, startOfDay } from 'date-fns';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarPlus, Keyboard, Settings, Video } from 'lucide-react';
import { toast } from 'sonner';
import { id as idLocale } from 'date-fns/locale';
import { useAuth } from '@/stores/useAuth';
import { ResHead } from '@/components/resources/ResourceParts';
import { DashLive } from '@/features/dashboard/components/DashboardParts';
import { Button } from '@/components/ui/button';
import { useHasPageAccess } from '@/hooks/usePermissions';
import { useMarkNotificationsRead } from '@/features/notifications/hooks/useMarkNotificationsRead';
import { NotificationCategory } from '@/components/notifications/types/notification.types';
import {
    useZoomAccounts,
    useZoomMergedCalendar,
    useZoomSocket,
    usePublicZoomSettings,
    useMyUpcomingBookings,
    useCalendarView,
    useBookingPanel,
} from '../hooks';
import type { MergedCalendarDay } from '../hooks/useZoomBooking';
import { ZoomUpcomingPanel } from '../components/ZoomResourceAside';
import { ZoomErrorBoundary } from '../components/ZoomErrorBoundary';
import { ZoomCalendarHeader } from '../components/ZoomCalendarHeader';
import { ZoomShortcutsModal } from '../components/ZoomShortcutsModal';
import { ZoomBookingModal } from '../components/ZoomBookingModal';
import { ZoomDayTimeline } from '../components/ZoomDayTimeline';
import { ZoomDateStrip } from '../components/ZoomDateStrip';
import { ZoomOccupancyGrid } from '../components/ZoomOccupancyGrid';
import { ZoomFreeAccountsPanel, defaultFreeSlot } from '../components/ZoomFreeAccountsPanel';
import { ZoomMyBookingsView } from '../components/ZoomMyBookingsView';
import { ZoomMatrixSkeleton } from '../components/ZoomSkeletons';
import {
    DEFAULT_STEP_MINUTES,
    accountAvailability,
    bookingsOf,
    dayLoad,
    displayWindow,
    fromMinutes,
    hourWindow,
    indexMergedDays,
    rangeDays,
    toMinutes,
    visibleDays,
    type TimeWindow,
} from '../utils/scheduleMatrix';

/** Opening this page counts as reading its notifications. */
const ZOOM_NOTIFICATIONS = { category: NotificationCategory.CATEGORY_ZOOM };
const NOW_TICK_MS = 60_000;
const DEFAULT_DURATION = 60;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
/** How long a just-made booking stays highlighted after its form closes. */
const HIGHLIGHT_MS = 2400;

function useNow(): Date {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), NOW_TICK_MS);
        return () => clearInterval(timer);
    }, []);
    return now;
}

export function ZoomCalendarPage() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const isAdmin = user?.role === 'ADMIN';
    useMarkNotificationsRead(ZOOM_NOTIFICATIONS);
    const { hasAccess: canBook } = useHasPageAccess('zoom_calendar');
    const now = useNow();

    const { view, range, currentDate, dateRange, setView, setRange, navigatePrev, navigateNext, navigateToDate, navigateToToday, openDay } = useCalendarView();
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [onlyMine, setOnlyMine] = useState(false);
    const panel = useBookingPanel();

    // Deep link (iPop calendar, /zoom-booking/:id): open that booking's detail once.
    const [searchParams] = useSearchParams();
    const linkedBookingId = searchParams.get('booking');
    const { openDetail } = panel;
    useEffect(() => {
        if (linkedBookingId) openDetail(linkedBookingId);
    }, [linkedBookingId, openDetail]);

    const { data: accounts, isLoading: accountsLoading } = useZoomAccounts();
    const safeAccounts = useMemo(() => accounts ?? [], [accounts]);
    const { data: settings } = usePublicZoomSettings();
    const { data: upcomingBookings = [], isLoading: upcomingLoading } = useMyUpcomingBookings();
    // Every account's changes refresh the matrix (no account filter any more).
    const { isConnected: socketConnected, hasTried: socketTried } = useZoomSocket(undefined);

    const isMatrix = view === 'matrix';
    const merged = useZoomMergedCalendar(isMatrix ? dateRange.start : undefined, isMatrix ? dateRange.end : undefined);
    const index = useMemo(() => indexMergedDays(merged.data as MergedCalendarDay[] | undefined), [merged.data]);

    const step = settings?.slotIntervalMinutes || DEFAULT_STEP_MINUTES;
    const bookingWindow: TimeWindow = useMemo(() => ({
        start: toMinutes(settings?.slotStartTime || '00:00'),
        end: toMinutes(settings?.slotEndTime || '23:59'),
    }), [settings?.slotStartTime, settings?.slotEndTime]);
    // One column per whole hour of the settings window (07.00 to 19.00 when settings are wider than 14 hours).
    const window = useMemo(
        () => hourWindow(displayWindow(settings?.slotStartTime, settings?.slotEndTime, index)),
        [settings?.slotStartTime, settings?.slotEndTime, index],
    );
    const days = useMemo(() => {
        const shown = visibleDays(rangeDays(range, currentDate), settings?.workingDays ?? ALL_WEEKDAYS, index);
        // The picked day always stays in the strip, even a weekend without meetings.
        if (range !== 'day' || shown.some((d) => isSameDay(d, currentDate))) return shown;
        return [...shown, startOfDay(currentDate)].sort((a, b) => a.getTime() - b.getTime());
    }, [range, currentDate, settings?.workingDays, index]);

    const accountIds = useMemo(() => safeAccounts.map((a) => a.id), [safeAccounts]);
    const dayKey = format(currentDate, 'yyyy-MM-dd');
    const loads = useMemo(
        () => new Map(days.map((d) => { const key = format(d, 'yyyy-MM-dd'); return [key, dayLoad(index, accountIds, key, window)] as const; })),
        [days, index, accountIds, window],
    );
    const blockedDates = useMemo(
        () => new Set([...index.days.values()].filter((d) => d.isBlocked).map((d) => d.date)),
        [index],
    );
    const dayMine = useMemo(
        () => accountIds.reduce((n, id) => n + bookingsOf(index, id, dayKey).filter((b) => b.isMine).length, 0),
        [accountIds, index, dayKey],
    );

    // Today's merged calendar backs the "Book Meeting" pick (shared with the free-accounts panel's default).
    const todaySlot = defaultFreeSlot(now, bookingWindow, step);
    const todayMerged = useZoomMergedCalendar(todaySlot.date, todaySlot.date);
    const todayIndex = useMemo(() => indexMergedDays(todayMerged.data as MergedCalendarDay[] | undefined), [todayMerged.data]);

    // A booking made here is highlighted in the schedule once its form closes.
    const pendingHighlight = useRef<string | null>(null);
    const [highlightId, setHighlightId] = useState<string | null>(null);
    useEffect(() => {
        if (!highlightId) return;
        const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
        return () => clearTimeout(timer);
    }, [highlightId]);
    const handleBookingCreated = useCallback((id: string) => {
        pendingHighlight.current = id;
        panel.openDetail(id);
    }, [panel]);
    const closePanel = useCallback(() => {
        panel.close();
        if (pendingHighlight.current) { setHighlightId(pendingHighlight.current); pendingHighlight.current = null; }
    }, [panel]);

    // Views slide in the direction you moved: later dates from the right, earlier from the left.
    const lastDate = useRef(currentDate);
    const direction = currentDate.getTime() >= lastDate.current.getTime() ? 1 : -1;
    useEffect(() => { lastDate.current = currentDate; }, [currentDate]);

    const openBooking = useCallback((zoomAccountId: string, date: string, time: string, durationMinutes?: number) => {
        if (!canBook) {
            toast.error('Anda tidak punya akses untuk booking Zoom');
            return;
        }
        panel.openBooking({ date, time, zoomAccountId, durationMinutes });
    }, [canBook, panel]);

    /** "Book Meeting": first account free at the next slot, falling back to the first account. */
    const openQuickBooking = useCallback(() => {
        const rows = accountAvailability(safeAccounts, todayIndex, todaySlot.date, todaySlot.minute, DEFAULT_DURATION, bookingWindow);
        const pick = rows.find((r) => r.free)?.account ?? safeAccounts[0];
        if (!pick) {
            toast.error('Tidak ada akun Zoom yang tersedia untuk booking');
            return;
        }
        openBooking(pick.id, todaySlot.date, fromMinutes(todaySlot.minute));
    }, [safeAccounts, todayIndex, todaySlot.date, todaySlot.minute, bookingWindow, openBooking]);

    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;
            if (e.metaKey || e.ctrlKey || e.altKey || panel.isOpen) return;
            const key = e.key.toLowerCase();
            if (e.key === '?') { e.preventDefault(); setShortcutsOpen(true); }
            else if (key === 't') { e.preventDefault(); navigateToToday(); }
            else if (key === 'b') { e.preventDefault(); openQuickBooking(); }
            else if (key === 'n' || (e.key === 'ArrowRight' && target === document.body)) { e.preventDefault(); navigateNext(); }
            else if (key === 'p' || (e.key === 'ArrowLeft' && target === document.body)) { e.preventDefault(); navigatePrev(); }
            else if (e.key === '/') { e.preventDefault(); document.getElementById('zoom-search')?.focus(); }
        };
        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [panel.isOpen, navigateToToday, navigateNext, navigatePrev, openQuickBooking]);

    const showEmptyState = isMatrix && !accountsLoading && safeAccounts.length === 0;
    const openSettings = isAdmin ? () => navigate('/zoom-settings') : undefined;
    const isDay = range === 'day';
    const dayCount = loads.get(dayKey)?.count ?? 0;
    const countText = isDay
        ? `${onlyMine ? `${dayMine} meeting Anda` : `${dayCount} meeting`} pada ${format(currentDate, 'EEEE d MMM', { locale: idLocale })}`
        : `${onlyMine ? `${index.mine} meeting Anda` : `${index.total} meeting`} di rentang ini`;

    const matrixContent = merged.isLoading || accountsLoading ? <ZoomMatrixSkeleton /> : (
        <>
            {isDay ? (
                <>
                    <ZoomDateStrip days={days} selected={currentDate} now={now} loads={loads} blockedDates={blockedDates} onSelect={navigateToDate} />
                    <div key={`day-${dayKey}`} className="zm-view" style={{ ['--dir' as string]: direction }}>
                    <ZoomDayTimeline
                        date={currentDate}
                        index={index}
                        accounts={safeAccounts}
                        window={window}
                        bookingWindow={bookingWindow}
                        step={step}
                        now={now}
                        canBook={canBook}
                        query={searchQuery}
                        onlyMine={onlyMine}
                        onOpenBooking={panel.openDetail}
                        onBook={openBooking}
                        highlightId={highlightId}
                    />
                    </div>
                </>
            ) : (
                <div key={`${range}-${dateRange.start}`} className="zm-view" style={{ ['--dir' as string]: direction }}>
                    <ZoomOccupancyGrid days={days} index={index} accounts={safeAccounts} window={window}
                        bookingWindow={bookingWindow} step={step} now={now} canBook={canBook}
                        onlyMine={onlyMine} compact={range === 'month'} highlightId={highlightId}
                        onOpenDay={openDay} onOpenBooking={panel.openDetail} onBook={openBooking} />
                </div>
            )}
            <div className="zm-foot">
                <span>{countText}</span>
                {isDay ? (
                    <>
                        <span className="zm-key"><i className="is-mine" />Milik Anda</span>
                        <span className="zm-key"><i className="is-past" />Sudah lewat</span>
                    </>
                ) : (
                    <span className="zm-key"><i className="is-load" />Makin pekat, makin penuh</span>
                )}
                <span className="zm-key"><i className="is-blocked" />Diblokir</span>
                <span className="zm-hint">{isDay ? (canBook ? 'Klik jam kosong untuk booking' : 'Arahkan ke blok untuk melihat detail') : (canBook ? 'Klik sel kosong untuk booking, sel berisi untuk lihat jadwal dan jam kosong' : 'Klik sel untuk melihat jadwal')}</span>
                <span className="res-spacer" />
                <button type="button" className="res-icon-btn" onClick={() => setShortcutsOpen(true)} aria-label="Pintasan keyboard" title="Pintasan keyboard (?)"><Keyboard aria-hidden="true" /></button>
                {openSettings && <button type="button" className="res-icon-btn" onClick={openSettings} aria-label="Pengaturan Zoom" title="Pengaturan Zoom"><Settings aria-hidden="true" /></button>}
            </div>
        </>
    );

    return (
        <ZoomErrorBoundary>
            <div className="res-page pb-24 lg:pb-0">
                <ResHead icon={Video} tone="blue" title="Zoom Calendar"
                    description={`Booking ruang meeting Zoom untuk ${safeAccounts.length || 'semua'} akun perusahaan`}
                    titleAdornment={<DashLive connected={socketConnected} pending={!socketTried}
                        title={socketConnected ? 'Jadwal diperbarui otomatis' : socketTried ? 'Update otomatis terputus. Booking tetap bisa; segarkan halaman untuk jadwal terbaru.' : undefined} />}
                    actions={canBook ? <Button variant="primary" onClick={openQuickBooking}><CalendarPlus aria-hidden="true" />Book Meeting</Button> : undefined} />
                <ZoomCalendarHeader
                    view={view}
                    range={range}
                    currentDate={currentDate}
                    onViewChange={setView}
                    onRangeChange={setRange}
                    onPrev={navigatePrev}
                    onNext={navigateNext}
                    onToday={navigateToToday}
                    onNavigateToDate={navigateToDate}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    onlyMine={onlyMine}
                    onOnlyMineChange={setOnlyMine}
                />
                {!isMatrix ? (
                    <section className="dash-panel zm-cal-panel" aria-label="Bookingan saya">
                        <ZoomMyBookingsView hideViewSwitcher defaultViewMode="calendar" onBookingClick={panel.openDetail} />
                    </section>
                ) : showEmptyState ? (
                    <div data-testid="no-accounts-empty-state" className="dash-panel zm-empty">
                        <Video className="h-8 w-8" aria-hidden="true" />
                        <h2 className="text-base font-semibold">Belum ada akun Zoom</h2>
                        <p className="text-sm text-muted-foreground">Akun Zoom perusahaan belum dikonfigurasi. Hubungi admin ICT untuk menambahkannya di Pengaturan Zoom.</p>
                    </div>
                ) : (
                    <div className="res-grid-main zm-main">
                        <section className="dash-panel zm-matrix-panel" aria-label="Jadwal semua akun Zoom">{matrixContent}</section>
                        <aside className="res-stack">
                            <ZoomFreeAccountsPanel
                                accounts={safeAccounts}
                                bookingWindow={bookingWindow}
                                step={step}
                                durations={settings?.allowedDurations}
                                now={now}
                                canBook={canBook}
                                onBook={openBooking}
                            />
                            <ZoomUpcomingPanel bookings={upcomingBookings} accounts={safeAccounts} onOpen={panel.openDetail} isLoading={upcomingLoading}
                                onBook={canBook ? openQuickBooking : undefined} />
                        </aside>
                    </div>
                )}
                <ZoomShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
                <ZoomBookingModal
                    open={panel.isOpen}
                    onClose={closePanel}
                    mode={panel.mode ?? 'booking'}
                    zoomAccountId={panel.context.zoomAccountId}
                    preselectedDate={panel.context.preselectedDate}
                    preselectedTime={panel.context.preselectedTime}
                    preselectedDuration={panel.context.durationMinutes}
                    bookingId={panel.context.bookingId}
                    booking={panel.context.booking}
                    accounts={safeAccounts}
                    onReschedule={panel.openReschedule}
                    onRescheduleSuccess={panel.close}
                    onBookingCreated={handleBookingCreated}
                />
            </div>
        </ZoomErrorBoundary>
    );
}


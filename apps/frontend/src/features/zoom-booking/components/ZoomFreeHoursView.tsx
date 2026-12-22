/**
 * "Jam Kosong": for each working day of a week, how many Zoom accounts are free each hour.
 * Clicking an hour fills the booking form's date and start time; the server picks the account.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, addWeeks, format, isSameDay, startOfDay, startOfWeek } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, Phone, Plus, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useZoomAccounts, useZoomMergedCalendar, usePublicZoomSettings } from '../hooks';
import type { MergedCalendarDay } from '../hooks/useZoomBooking';
import {
    DEFAULT_STEP_MINUTES,
    displayWindow,
    formatClock,
    fromMinutes,
    hourWindow,
    indexMergedDays,
    toMinutes,
    visibleDays,
} from '../utils/scheduleMatrix';
import { freeHourGrid, freeHourRows, freeLevel, openHourCount, type FreeHourCell } from '../utils/freeHours';
import { ICT_ZOOM_HELP_TEXT } from '../constants/ictContact';
import './zoom-client.css';

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const NOW_TICK_MS = 60_000;

export interface ZoomFreeHoursViewProps {
    /** Fill the booking form with this date and start time. */
    onPick: (date: string, time: string) => void;
    /** Date and start time the form currently holds, drawn as selected. */
    selected?: { date?: string; time?: string };
}

function useNow(): Date {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), NOW_TICK_MS);
        return () => clearInterval(timer);
    }, []);
    return now;
}

function cellWord(cell: FreeHourCell): string {
    switch (cell.state) {
        case 'open': return 'akun kosong';
        case 'full': return 'Penuh';
        case 'past': return 'Lewat';
        case 'closed': return 'Tutup';
        case 'blocked': return 'Diblokir';
        default: return 'Libur';
    }
}

/** What a day has left: free hours, or why it has none. */
function daySummary(cells: FreeHourCell[]): string {
    const open = cells.filter((c) => c.state === 'open').length;
    if (open) return `${open} jam kosong`;
    if (cells.length && cells.every((c) => c.state === 'blocked')) return 'Diblokir';
    if (cells.length && cells.every((c) => c.state === 'off')) return 'Libur';
    if (cells.some((c) => c.state === 'full')) return 'Penuh';
    return 'Sudah lewat';
}

function cellLabel(day: Date, cell: FreeHourCell): string {
    const when = `${format(day, 'EEEE d MMMM', { locale: idLocale })}, ${formatClock(cell.hour)}`;
    const mine = cell.mine ? ' Anda punya meeting di jam ini.' : '';
    if (cell.state === 'open') return `${when}: ${cell.free} dari ${cell.total} akun kosong. Pilih untuk mengisi form mulai ${formatClock(cell.pick)}.${mine}`;
    if (cell.state === 'full') return `${when}: semua akun penuh. Hubungi ${ICT_ZOOM_HELP_TEXT} untuk dibantu buat Zoom.${mine}`;
    return `${when}: ${cellWord(cell).toLowerCase()}.${mine}`;
}

export function ZoomFreeHoursView({ onPick, selected }: ZoomFreeHoursViewProps) {
    const now = useNow();
    const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
    const [dayPick, setDayPick] = useState<Date>(() => startOfDay(new Date()));
    const lastWeek = useRef(weekStart);
    const direction = weekStart.getTime() >= lastWeek.current.getTime() ? 1 : -1;
    useEffect(() => { lastWeek.current = weekStart; }, [weekStart]);

    const start = format(weekStart, 'yyyy-MM-dd');
    const end = format(addDays(weekStart, 6), 'yyyy-MM-dd');
    const { data: accounts = [], isLoading: accountsLoading } = useZoomAccounts();
    const { data: settings } = usePublicZoomSettings();
    const merged = useZoomMergedCalendar(start, end);
    const index = useMemo(() => indexMergedDays(merged.data as MergedCalendarDay[] | undefined), [merged.data]);

    const workingDays = settings?.workingDays ?? ALL_WEEKDAYS;
    const step = settings?.slotIntervalMinutes || DEFAULT_STEP_MINUTES;
    const bookingWindow = useMemo(() => ({
        start: toMinutes(settings?.slotStartTime || '07:00'),
        end: toMinutes(settings?.slotEndTime || '18:00'),
    }), [settings?.slotStartTime, settings?.slotEndTime]);
    const window = useMemo(() => hourWindow(displayWindow(settings?.slotStartTime, settings?.slotEndTime, index)), [settings?.slotStartTime, settings?.slotEndTime, index]);
    const days = useMemo(
        () => visibleDays(Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), workingDays, index),
        [weekStart, workingDays, index],
    );
    const grid = useMemo(
        () => freeHourGrid({ accounts, index, days, window, bookingWindow, step, now, workingDays }),
        [accounts, index, days, window, bookingWindow, step, now, workingDays],
    );
    const rows = freeHourRows(window);

    // On a phone only one day shows; keep it inside the week on screen.
    const shownDay = days.find((d) => isSameDay(d, dayPick))
        ?? days.find((d) => openHourCount(grid.get(format(d, 'yyyy-MM-dd'))) > 0)
        ?? days[0];

    const moveWeek = (delta: number) => setWeekStart((w) => addWeeks(w, delta));
    const thisWeek = () => { setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 })); setDayPick(startOfDay(new Date())); };
    const isThisWeek = isSameDay(weekStart, startOfWeek(now, { weekStartsOn: 1 }));
    const loading = merged.isLoading || accountsLoading;
    const weekLabel = days.length
        ? `${format(days[0], 'd MMM', { locale: idLocale })} – ${format(days[days.length - 1], 'd MMM yyyy', { locale: idLocale })}`
        : format(weekStart, 'MMMM yyyy', { locale: idLocale });

    return (
        <div className="zf">
            <div className="zf-head">
                <div className="zf-nav">
                    <button type="button" className="zf-icon" onClick={() => moveWeek(-1)} aria-label="Minggu sebelumnya"><ChevronLeft aria-hidden="true" /></button>
                    <h3 aria-live="polite">{weekLabel}</h3>
                    <button type="button" className="zf-icon" onClick={() => moveWeek(1)} aria-label="Minggu berikutnya"><ChevronRight aria-hidden="true" /></button>
                    {!isThisWeek && <button type="button" className="zf-today" onClick={thisWeek}>Minggu ini</button>}
                </div>
                <div className="zf-legend" aria-hidden="true">
                    <span><i className="is-many" />Banyak kosong</span>
                    <span><i className="is-few" />Tinggal sedikit</span>
                    <span><i className="is-none" />Penuh</span>
                    <span><i className="is-mine" />Meeting Anda</span>
                </div>
            </div>

            {loading ? (
                <div className="zf-skeleton" aria-label="Memuat jam kosong">
                    {Array.from({ length: 30 }, (_, i) => <span key={i} style={{ animationDelay: `${(i % 6) * 60}ms` }} />)}
                </div>
            ) : (
                <>
                    <div className="zf-strip" role="toolbar" aria-label="Pilih hari">
                        {days.map((d) => {
                            const key = format(d, 'yyyy-MM-dd');
                            const open = openHourCount(grid.get(key));
                            return (
                                <button key={key} type="button" aria-pressed={isSameDay(d, shownDay)} onClick={() => setDayPick(d)}
                                    className={cn(isSameDay(d, now) && 'is-today', open === 0 && 'is-full')}>
                                    <small>{format(d, 'EEE', { locale: idLocale })}</small>
                                    <b>{format(d, 'd')}</b>
                                    <em>{open ? `${open} jam` : daySummary(grid.get(key) ?? [])}</em>
                                </button>
                            );
                        })}
                    </div>

                    <div key={start} className="zf-grid zm-view" style={{ ['--zf-days' as string]: days.length, ['--dir' as string]: direction }}>
                        <div className="zf-axis" aria-hidden="true">
                            <div className="zf-corner" />
                            {rows.map((h) => <div key={h} className="zf-hour">{formatClock(h)}</div>)}
                        </div>
                        {days.map((d) => {
                            const key = format(d, 'yyyy-MM-dd');
                            const cells = grid.get(key) ?? [];
                            const open = openHourCount(cells);
                            const isToday = isSameDay(d, now);
                            return (
                                <div key={key} className={cn('zf-col', isToday && 'is-today', isSameDay(d, shownDay) && 'is-shown')} role="group"
                                    aria-label={`${format(d, 'EEEE d MMMM', { locale: idLocale })}: ${daySummary(cells)}`}>
                                    <div className="zf-day">
                                        <span>{format(d, 'EEE', { locale: idLocale })} <b>{format(d, 'd')}</b></span>
                                        <small>{isToday ? 'Hari ini · ' : ''}{daySummary(cells)}</small>
                                    </div>
                                    {cells.map((cell) => {
                                        const level = freeLevel(cell);
                                        const pickTime = formatClock(cell.pick);
                                        const pickValue = fromMinutes(cell.pick);
                                        const isSelected = selected?.date === key && selected?.time === pickValue;
                                        // A full hour still fills the form, which then shows how to reach ICT.
                                        const canPick = cell.state === 'open' || cell.state === 'full';
                                        return (
                                            <button
                                                key={cell.hour}
                                                type="button"
                                                disabled={!canPick}
                                                aria-pressed={canPick ? isSelected : undefined}
                                                aria-label={cellLabel(d, cell)}
                                                title={cellLabel(d, cell)}
                                                onClick={() => onPick(key, pickValue)}
                                                className={cn('zf-cell', `is-${cell.state}`, `lv-${level}`, isSelected && 'is-selected', cell.mine && 'has-mine')}
                                            >
                                                <span className="zf-hour-inline" aria-hidden="true">{formatClock(cell.hour)}</span>
                                                <span className="zf-count">
                                                    {cell.state === 'open' ? <><b>{cell.free}</b> {cellWord(cell)}</> : cellWord(cell)}
                                                </span>
                                                {cell.state === 'open' && (
                                                    <span className="zf-go" aria-hidden="true"><Plus />Pilih {pickTime}</span>
                                                )}
                                                {cell.state === 'full' && (
                                                    <span className="zf-go is-help" aria-hidden="true"><Phone />Minta bantuan ICT</span>
                                                )}
                                                {cell.mine && <span className="zf-mine" aria-hidden="true" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            );
                        })}
                    </div>
                </>
            )}

            <div className="zf-foot">
                <Sparkles aria-hidden="true" />
                <span>Klik jam yang masih kosong. Tanggal dan jam langsung terisi di form, akun Zoom dipilihkan sistem.</span>
                <span className="zf-help"><Phone aria-hidden="true" />Semua penuh? Hubungi {ICT_ZOOM_HELP_TEXT} untuk dibantu buat Zoom.</span>
            </div>
        </div>
    );
}

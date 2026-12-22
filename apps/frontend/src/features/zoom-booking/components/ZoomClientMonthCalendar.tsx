import { useEffect, useMemo, useRef, useState } from 'react';
import {
    format,
    addMonths,
    subMonths,
    startOfMonth,
    endOfMonth,
    startOfWeek,
    endOfWeek,
    eachDayOfInterval,
    isSameMonth,
    isToday,
    isPast,
    parseISO,
} from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import {
    ChevronLeft,
    ChevronRight,
    Plus,
    Video,
    CalendarCheck,
    CalendarPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ZoomBooking } from '../types';
import './zoom-client.css';

interface ZoomClientMonthCalendarProps {
    bookings: ZoomBooking[];
    selectedDate?: string;
    onDateSelect?: (dateStr: string) => void;
    onBookingClick?: (bookingId: string) => void;
    /** Month on screen when the parent controls it (so it can load how full each day is). */
    month?: Date;
    onMonthChange?: (month: Date) => void;
    /** How full all Zoom accounts are per day (0..1), by yyyy-MM-dd. */
    loads?: Map<string, number>;
    /** A booking just made, pulsed twice. */
    highlightId?: string | null;
}

const WEEK_DAYS = [
    { label: 'Senin', short: 'Sen' },
    { label: 'Selasa', short: 'Sel' },
    { label: 'Rabu', short: 'Rab' },
    { label: 'Kamis', short: 'Kam' },
    { label: 'Jumat', short: 'Jum' },
    { label: 'Sabtu', short: 'Sab' },
    { label: 'Minggu', short: 'Min' },
];

function normalizeDateStr(rawDate: string | Date | undefined): string {
    if (!rawDate) return '';
    if (typeof rawDate === 'string') {
        return rawDate.split('T')[0];
    }
    return format(new Date(rawDate), 'yyyy-MM-dd');
}

function loadWord(fraction: number): string {
    if (fraction >= 0.75) return 'akun Zoom hampir penuh';
    if (fraction >= 0.4) return 'akun Zoom cukup ramai';
    if (fraction > 0) return 'akun Zoom longgar';
    return 'akun Zoom kosong';
}

export function ZoomClientMonthCalendar({
    bookings,
    selectedDate,
    onDateSelect,
    onBookingClick,
    month,
    onMonthChange,
    loads,
    highlightId,
}: ZoomClientMonthCalendarProps) {
    const [ownMonth, setOwnMonth] = useState<Date>(() => new Date());
    const currentMonth = month ?? ownMonth;
    const setCurrentMonth = (next: Date) => {
        if (onMonthChange) onMonthChange(next);
        else setOwnMonth(next);
    };

    // Months slide in from the side you moved to.
    const lastMonth = useRef(currentMonth);
    const direction = currentMonth.getTime() >= lastMonth.current.getTime() ? 1 : -1;
    useEffect(() => { lastMonth.current = currentMonth; }, [currentMonth]);

    // Map bookings by date string YYYY-MM-DD
    const bookingsByDate = useMemo(() => {
        const map = new Map<string, ZoomBooking[]>();
        for (const b of bookings) {
            const dateStr = normalizeDateStr(b.bookingDate);
            if (!dateStr) continue;
            if (!map.has(dateStr)) {
                map.set(dateStr, []);
            }
            map.get(dateStr)!.push(b);
        }
        for (const list of map.values()) {
            list.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
        }
        return map;
    }, [bookings]);

    const calendarDays = useMemo(() => {
        const monthStart = startOfMonth(currentMonth);
        const monthEnd = endOfMonth(currentMonth);
        const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
        const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
        return eachDayOfInterval({ start: gridStart, end: gridEnd });
    }, [currentMonth]);

    // Your meetings in this month (cancelled ones left out, as the chips strike them through).
    const thisMonthBookingsCount = useMemo(() => {
        let count = 0;
        for (const day of calendarDays) {
            if (isSameMonth(day, currentMonth)) {
                const dateStr = format(day, 'yyyy-MM-dd');
                count += (bookingsByDate.get(dateStr) || []).filter((b) => b.status !== 'CANCELLED').length;
            }
        }
        return count;
    }, [calendarDays, currentMonth, bookingsByDate]);

    const monthName = format(currentMonth, 'MMMM', { locale: idLocale });
    const canBookThisMonth = !isPast(endOfMonth(currentMonth));

    return (
        <div className="zc flex flex-col h-full select-none">
            {/* Header: Month Navigation and Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border/40 bg-muted/20">
                <div className="flex items-center gap-2.5">
                    <h3 className="text-base font-bold text-foreground capitalize tracking-tight">
                        {format(currentMonth, 'MMMM yyyy', { locale: idLocale })}
                    </h3>
                    <Badge
                        key={thisMonthBookingsCount}
                        variant="secondary"
                        className="zc-badge-pop text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200/60 dark:border-blue-800/60"
                    >
                        {thisMonthBookingsCount} meeting Anda
                    </Badge>
                </div>

                <div className="flex items-center gap-1">
                    {!isSameMonth(currentMonth, new Date()) && (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentMonth(new Date())}
                            className="h-8 px-2.5 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-background/80 shadow-2xs border-border/60"
                        >
                            Bulan ini
                        </Button>
                    )}
                    <div className="flex items-center rounded-lg border border-border/60 bg-background p-0.5 shadow-2xs">
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
                            className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground active:scale-90 transition-transform"
                            aria-label="Bulan Sebelumnya"
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
                            className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground active:scale-90 transition-transform"
                            aria-label="Bulan Berikutnya"
                        >
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                    </div>
                </div>
            </div>

            {/* Days of Week Row */}
            <div className="grid grid-cols-7 border-b border-border/40 bg-muted/30 text-center text-xs font-bold text-muted-foreground">
                {WEEK_DAYS.map((d, i) => (
                    <div
                        key={d.short}
                        className={cn(
                            "py-2 uppercase tracking-wider text-[11px]",
                            i >= 5 ? "text-amber-600 dark:text-amber-500 font-semibold" : ""
                        )}
                    >
                        <span className="hidden sm:inline">{d.label}</span>
                        <span className="sm:hidden">{d.short}</span>
                    </div>
                ))}
            </div>

            {/* Calendar Days Matrix */}
            <div className="relative flex-1 flex flex-col min-h-0">
            <div
                key={format(currentMonth, 'yyyy-MM')}
                className="zc-month grid grid-cols-7 flex-1 auto-rows-fr gap-px bg-border/40 overflow-y-auto"
                style={{ ['--dir' as string]: direction }}
            >
                {calendarDays.map((day) => {
                    const dateStr = format(day, 'yyyy-MM-dd');
                    const dayBookings = bookingsByDate.get(dateStr) || [];
                    const isCurrentMonth = isSameMonth(day, currentMonth);
                    const isCurrentDay = isToday(day);
                    const isPastDay = isPast(day) && !isToday(day);
                    const isSelected = selectedDate === dateStr;
                    const bookable = isCurrentMonth && !isPastDay;
                    const load = loads?.get(dateStr);
                    const dayLabel = `${format(day, 'EEEE d MMMM', { locale: idLocale })}: ${dayBookings.length ? `${dayBookings.length} meeting Anda` : 'belum ada meeting Anda'}${load !== undefined ? `, ${loadWord(load)}` : ''}${bookable ? '. Pilih untuk booking di tanggal ini.' : ''}`;

                    return (
                        <div
                            key={dateStr}
                            role={bookable ? 'button' : undefined}
                            tabIndex={bookable ? 0 : undefined}
                            aria-label={dayLabel}
                            aria-pressed={bookable ? isSelected : undefined}
                            onKeyDown={(e) => {
                                if (bookable && (e.key === 'Enter' || e.key === ' ')) {
                                    e.preventDefault();
                                    onDateSelect?.(dateStr);
                                }
                            }}
                            onClick={() => {
                                if (isPastDay) {
                                    toast.info('Tanggal ini sudah lewat. Pilih hari ini atau tanggal mendatang.');
                                    return;
                                }
                                onDateSelect?.(dateStr);
                            }}
                            className={cn(
                                "zc-day group relative flex flex-col p-1.5 sm:p-2 pb-3 sm:pb-3.5 min-h-[85px] sm:min-h-[105px]",
                                isPastDay ? "cursor-default bg-slate-50/40 dark:bg-slate-900/30" : "cursor-pointer",
                                isCurrentMonth ? "bg-card hover:bg-muted/30" : "bg-muted/20 text-muted-foreground/40",
                                bookable && "is-bookable",
                                isSelected && "is-picked",
                                isCurrentDay && !isSelected && "bg-blue-50/15 dark:bg-blue-950/10"
                            )}
                        >
                            <div className="flex items-center justify-between mb-1">
                                <span
                                    className={cn(
                                        "zc-num inline-flex items-center justify-center text-xs font-semibold rounded-full w-6 h-6 transition-all",
                                        isCurrentDay
                                            ? "bg-blue-600 text-white font-bold shadow-xs"
                                            : isSelected
                                            ? "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 font-bold"
                                            : isPastDay
                                            ? "text-muted-foreground/60"
                                            : isCurrentMonth
                                            ? "text-foreground group-hover:text-blue-600 dark:group-hover:text-blue-400"
                                            : "text-muted-foreground/50"
                                    )}
                                >
                                    {format(day, 'd')}
                                </span>

                                {dayBookings.length > 0 && (
                                    <span className="text-[10px] font-bold text-muted-foreground/80 sm:hidden">
                                        {dayBookings.length}m
                                    </span>
                                )}
                            </div>

                            <div className={cn("flex-1 flex flex-col gap-1 overflow-hidden", isPastDay && "opacity-70")}>
                                {dayBookings.slice(0, 3).map((b) => {
                                    const accColor = b.zoomAccount?.colorHex || '#3b82f6';
                                    const timeDisplay = b.startTime ? b.startTime.slice(0, 5) : '';

                                    return (
                                        <button
                                            type="button"
                                            key={b.id}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onBookingClick?.(b.id);
                                            }}
                                            className={cn(
                                                "zc-chip flex w-full items-center gap-1 px-1.5 py-0.5 rounded text-left text-[10px] font-medium border border-border/50 shadow-2xs hover:shadow-xs cursor-pointer overflow-hidden text-foreground bg-background hover:border-blue-400/80 group/chip",
                                                b.status === 'CANCELLED' && "opacity-60 line-through bg-muted/40",
                                                highlightId === b.id && "is-new"
                                            )}
                                            style={{
                                                borderLeftWidth: '3px',
                                                borderLeftColor: accColor,
                                            }}
                                            title={`${timeDisplay} ${b.title || 'Zoom Meeting'} (${b.zoomAccount?.name || 'Zoom'})${b.meeting?.recordingUrl ? ' • [Rekaman Tersedia]' : ''}`}
                                        >
                                            {timeDisplay && (
                                                <span className="font-mono text-[9.5px] font-semibold text-muted-foreground shrink-0 group-hover/chip:text-blue-600 dark:group-hover/chip:text-blue-400">
                                                    {timeDisplay}
                                                </span>
                                            )}
                                            <span className="truncate text-[10px] font-medium flex-1">
                                                {b.title || 'Zoom Meeting'}
                                            </span>
                                            {b.meeting?.recordingUrl && (
                                                <span
                                                    className="shrink-0 inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 text-[8.5px] font-bold border border-emerald-300/50 dark:border-emerald-800"
                                                    title="Rekaman Cloud Zoom Tersedia"
                                                >
                                                    <Video className="w-2.5 h-2.5 fill-current" />
                                                    <span className="hidden xl:inline">REC</span>
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}

                                {dayBookings.length > 3 && (
                                    <div
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (!isPastDay) onDateSelect?.(dateStr);
                                        }}
                                        className="text-[9.5px] font-bold text-blue-600 dark:text-blue-400 hover:underline px-1 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer transition-colors"
                                    >
                                        +{dayBookings.length - 3} meeting lagi
                                    </div>
                                )}
                            </div>

                            {bookable && <span className="zc-add" aria-hidden="true"><Plus /></span>}

                            {isCurrentMonth && load !== undefined && !isPastDay && (
                                <span className={cn('zc-load', load >= 0.75 ? 'is-high' : load >= 0.4 ? 'is-mid' : '')} aria-hidden="true">
                                    <i style={{ width: `${Math.max(load > 0 ? 6 : 0, Math.round(load * 100))}%` }} />
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>

            {thisMonthBookingsCount === 0 && (
                <div className="zc-empty" key={`empty-${format(currentMonth, 'yyyy-MM')}`}>
                    <div>
                        <CalendarPlus aria-hidden="true" />
                        <b>Belum ada meeting Anda di {monthName}</b>
                        <p>{canBookThisMonth ? 'Klik tanggal untuk booking. Jam mulai langsung terisi dengan jam kosong pertama.' : 'Bulan ini sudah lewat.'}</p>
                    </div>
                </div>
            )}
            </div>

            {/* Bottom Context Info Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-t border-border/40 bg-muted/10 text-xs text-muted-foreground">
                <div className="flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Klik tanggal untuk booking, klik meeting untuk detail.{loads ? ' Garis di bawah tanggal: seberapa penuh akun Zoom hari itu.' : ''}</span>
                </div>
                {selectedDate && (
                    <div key={selectedDate} className="zc-badge-pop flex items-center gap-1.5 font-medium text-foreground text-[11px] bg-background border border-border px-2 py-0.5 rounded-md shadow-2xs">
                        <span className="text-muted-foreground">Tanggal dipilih:</span>
                        <strong className="text-blue-600 dark:text-blue-400">
                            {format(parseISO(selectedDate), 'EEEE, d MMMM yyyy', { locale: idLocale })}
                        </strong>
                    </div>
                )}
            </div>
        </div>
    );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format, parseISO, isFuture, isToday, isPast } from 'date-fns';
import { CalendarPlus, Video, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BookingDetailsModal, SimpleBookingForm, ZoomMyBookingsView } from '../components';
import { useMyBookings } from '../hooks';
import { useMarkNotificationsRead } from '@/features/notifications/hooks/useMarkNotificationsRead';
import { NotificationCategory } from '@/components/notifications/types/notification.types';

/** Opening this page counts as reading its notifications. */
const ZOOM_NOTIFICATIONS = { category: NotificationCategory.CATEGORY_ZOOM };
/** How long a just-made booking stays highlighted after its detail window closes. */
const HIGHLIGHT_MS = 2400;

export function ClientZoomBookingPage() {
    useMarkNotificationsRead(ZOOM_NOTIFICATIONS);
    const [mobileTab, setMobileTab] = useState<'form' | 'bookings'>('form');
    const [isFormVisible, setIsFormVisible] = useState(true);
    const [selectedDate, setSelectedDate] = useState<string>('');
    // Detail modal: a booking just created, or one opened by deep link (iPop calendar, /zoom-booking/:id).
    const [searchParams] = useSearchParams();
    const [detailBookingId, setDetailBookingId] = useState<string | null>(() => searchParams.get('booking'));
    const { data: bookings } = useMyBookings();

    const upcomingCount = useMemo(() => {
        if (!bookings) return 0;
        let count = 0;
        for (const b of bookings) {
            const rawDate = b.bookingDate;
            if (!rawDate) continue;
            const dateStr = typeof rawDate === 'string' ? rawDate.split('T')[0] : format(new Date(rawDate), 'yyyy-MM-dd');
            const date = parseISO(dateStr);
            if (isFuture(date) || isToday(date)) count++;
        }
        return count;
    }, [bookings]);

    // Date or hour picked outside the form: the form fills itself (start time included) and glows once.
    const [prefill, setPrefill] = useState<{ date: string; time?: string; key: number } | undefined>();
    const [formStart, setFormStart] = useState('');
    const [flashing, setFlashing] = useState(false);

    const fillForm = useCallback((dateStr: string, time?: string) => {
        const date = parseISO(dateStr);
        if (isPast(date) && !isToday(date)) {
            toast.warning('Tanggal ini sudah lewat. Silakan pilih hari ini atau tanggal mendatang.');
            return;
        }
        setSelectedDate(dateStr);
        setPrefill((p) => ({ date: dateStr, time, key: (p?.key ?? 0) + 1 }));
        setIsFormVisible(true);
        setFlashing(true);

        // On a phone the form is its own tab: go there so the next step is in view.
        const isSmall = typeof window !== 'undefined' && window.innerWidth < 1024;
        if (isSmall) setMobileTab('form');

        setTimeout(() => {
            const formSection = document.getElementById('booking-form-section');
            const rect = formSection?.getBoundingClientRect();
            if (formSection && rect && (isSmall || rect.top < 0 || rect.bottom > window.innerHeight)) {
                formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            const titleInput = document.getElementById('simple-booking-title') as HTMLInputElement | null;
            if (titleInput && !titleInput.value) titleInput.focus({ preventScroll: true });
        }, 150);
    }, []);

    const handleDateSelectFromCalendar = useCallback((dateStr: string) => fillForm(dateStr), [fillForm]);
    const handlePickSlot = useCallback((dateStr: string, time: string) => fillForm(dateStr, time), [fillForm]);

    // A booking made here pulses in "Kalender Saya" once its detail window closes.
    const pendingHighlight = useRef<string | null>(null);
    const [highlightId, setHighlightId] = useState<string | null>(null);
    useEffect(() => {
        if (!highlightId) return;
        const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
        return () => clearTimeout(timer);
    }, [highlightId]);
    const handleBookingCreated = useCallback((id: string) => {
        pendingHighlight.current = id;
        setDetailBookingId(id);
    }, []);
    const closeDetail = useCallback(() => {
        setDetailBookingId(null);
        if (pendingHighlight.current) {
            setHighlightId(pendingHighlight.current);
            pendingHighlight.current = null;
            setMobileTab('bookings');
        }
    }, []);

    return (
        <div className="w-full space-y-4 lg:space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 px-1">
                <div className="flex items-center gap-3 sm:gap-4">
                    <div className="relative shrink-0">
                        <img
                            src="/characters/mascot-calendar.png"
                            alt="Zoom Calendar Mascot"
                            className="w-14 h-14 sm:w-16 sm:h-16 object-contain filter drop-shadow-sm transition-transform hover:scale-105 duration-200"
                            onError={(e) => {
                                (e.target as HTMLElement).style.display = 'none';
                            }}
                        />
                    </div>
                    <header className="space-y-0.5">
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.16em] text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-md border border-blue-500/20">
                                Zoom Schedule
                            </span>
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
                            Booking Zoom
                        </h1>
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                            Buat jadwal meeting Zoom baru dan kelola seluruh daftar meeting Anda.
                        </p>
                    </header>
                </div>

                {/* Desktop Toggle: Focus Matrix / Expand View */}
                <div className="hidden lg:flex items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setIsFormVisible(!isFormVisible)}
                        className={cn(
                            "cursor-pointer gap-2 rounded-xl text-xs font-semibold transition-all shadow-2xs border-border/80",
                            !isFormVisible && "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800"
                        )}
                        title={isFormVisible ? "Sembunyikan form agar tampilan matriks/kalender lebih luas" : "Buka form untuk membuat meeting"}
                    >
                        {isFormVisible ? (
                            <>
                                <PanelLeftClose className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                                <span>Sembunyikan Form (Mode Luas)</span>
                            </>
                        ) : (
                            <>
                                <PanelLeftOpen className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                <span>Buka Form Booking</span>
                            </>
                        )}
                    </Button>
                </div>
            </div>

            {/* Mobile Tab Switcher (Visible on < lg screens) */}
            <div className="flex rounded-2xl bg-slate-100 p-1 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60 lg:hidden shadow-xs">
                <button
                    type="button"
                    onClick={() => setMobileTab('form')}
                    className={cn(
                        "flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-semibold transition-all duration-200 cursor-pointer",
                        mobileTab === 'form'
                            ? "bg-white text-blue-600 shadow-sm dark:bg-slate-700 dark:text-blue-400 font-bold"
                            : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    )}
                >
                    <CalendarPlus className="h-4 w-4" />
                    <span>Buat Meeting</span>
                </button>

                <button
                    type="button"
                    onClick={() => setMobileTab('bookings')}
                    className={cn(
                        "flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-semibold transition-all duration-200 cursor-pointer",
                        mobileTab === 'bookings'
                            ? "bg-white text-blue-600 shadow-sm dark:bg-slate-700 dark:text-blue-400 font-bold"
                            : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    )}
                >
                    <Video className="h-4 w-4" />
                    <span>Kalender & Meeting</span>
                    {upcomingCount > 0 && (
                        <span
                            className={cn(
                                "inline-flex items-center justify-center px-1.5 py-0.2 rounded-full text-[10px] tabular-nums font-bold",
                                mobileTab === 'bookings'
                                    ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                                    : "bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            )}
                        >
                            {upcomingCount}
                        </span>
                    )}
                </button>
            </div>

            <div className="flex flex-col items-stretch gap-4 lg:flex-row lg:items-start lg:gap-5">
                {/* Form Section: Shown on desktop when isFormVisible, or mobile when mobileTab === 'form' */}
                <section
                    id="booking-form-section"
                    aria-labelledby="booking-form-heading"
                    onAnimationEnd={(e) => { if (e.target === e.currentTarget) setFlashing(false); }}
                    className={cn(
                        flashing && "zc-flash",
                        "rounded-2xl bg-card p-5 shadow-[0_14px_35px_rgba(15,23,42,0.055)] dark:shadow-none border border-border/50 lg:sticky lg:top-6 lg:w-[320px] xl:w-[340px] lg:shrink-0",
                        mobileTab === 'form' ? 'block' : 'hidden',
                        isFormVisible ? 'lg:block' : 'lg:hidden'
                    )}
                >
                    <div className="mb-5 flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                            <img
                                src="/characters/mascot-calendar.png"
                                alt=""
                                className="w-8 h-8 object-contain shrink-0 filter drop-shadow-xs"
                                onError={(e) => {
                                    (e.target as HTMLElement).style.display = 'none';
                                }}
                            />
                            <div>
                                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
                                    Detail meeting
                                </p>
                                <h2 id="booking-form-heading" className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                                    Buat meeting
                                </h2>
                            </div>
                        </div>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setIsFormVisible(false)}
                            className="hidden lg:flex h-7 w-7 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded-lg"
                            title="Sembunyikan Form"
                        >
                            <PanelLeftClose className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                    <SimpleBookingForm
                        selectedDate={selectedDate}
                        onDateChange={setSelectedDate}
                        prefill={prefill}
                        onStartTimeChange={setFormStart}
                        onBookingCreated={handleBookingCreated}
                    />
                </section>

                {/* My Bookings Section: Shown on desktop or when mobileTab === 'bookings' */}
                <section
                    aria-label="Daftar meeting saya"
                    className={cn(
                        "min-h-[540px] lg:min-h-[660px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-[0_14px_35px_rgba(15,23,42,0.055)] dark:shadow-none border border-border/50",
                        mobileTab === 'bookings' ? 'flex' : 'hidden lg:flex'
                    )}
                >
                    <ZoomMyBookingsView
                        selectedDate={selectedDate}
                        selectedTime={formStart}
                        onDateSelect={handleDateSelectFromCalendar}
                        onPickSlot={handlePickSlot}
                        highlightId={highlightId}
                    />
                </section>
            </div>

            {detailBookingId && (
                <BookingDetailsModal
                    isOpen
                    bookingId={detailBookingId}
                    onClose={closeDetail}
                />
            )}
        </div>
    );
}


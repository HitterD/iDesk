import { useEffect, useRef, useState, useMemo } from 'react';
import { addDays, format, parseISO, isSameDay } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { CheckCircle2, Loader2, Video, XCircle, AlertTriangle, Clock, Phone, TimerOff } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { Textarea } from '@/components/ui/textarea';
import {
    useCheckAvailability,
    useCreateBooking,
    useDurationOptions,
    usePublicZoomSettings,
    useDaySlotsAvailability,
    useZoomAccounts,
    useZoomMergedCalendar,
} from '../hooks';
import type { MergedCalendarDay } from '../hooks/useZoomBooking';
import { accountAvailability, formatClock, indexMergedDays, toMinutes } from '../utils/scheduleMatrix';
import { ICT_ZOOM_HELP, ICT_ZOOM_HELP_TEXT } from '../constants/ictContact';
import type { CreateBookingDto } from '../types';
import { SimpleRecurringField } from './SimpleRecurringField';
import { ZoomTimeSelect, type TimeSlotOption } from './ZoomTimeSelect';
import { ZoomEndTimeSelect, type EndTimeOption } from './ZoomEndTimeSelect';
import { ZoomParticipantPicker } from './ZoomParticipantPicker';
import './zoom-client.css';


const DEFAULT_SLOT_INTERVAL_MINUTES = 30;

function calculateEndTime(startTime: string, durationMinutes: number): string {
    if (!startTime) return '';
    const [h, m] = startTime.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return '';
    const totalMins = h * 60 + m + durationMinutes;
    const endH = Math.floor(totalMins / 60) % 24;
    const endM = totalMins % 60;
    return `${endH.toString().padStart(2, '0')}:${endM.toString().padStart(2, '0')}`;
}

export function calculateDuration(startTime: string, endTime: string): number {
    if (!startTime || !endTime) return 60;
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    if (isNaN(sh) || isNaN(sm) || isNaN(eh) || isNaN(em)) return 60;
    const totalStart = sh * 60 + sm;
    const totalEnd = eh * 60 + em;
    const diff = totalEnd - totalStart;
    return diff > 0 ? diff : 60;
}

export function formatDurationLabel(minutes: number): string {
    if (minutes < 60) return `${minutes} menit`;
    const hours = Math.floor(minutes / 60);
    const remainingMins = minutes % 60;
    if (remainingMins === 0) return `${hours} jam`;
    return `${hours} jam ${remainingMins} mnt`;
}

export function buildRecurrencePattern(freq: string, interval: number, until: string): string {
    const untilClause = until ? `;UNTIL=${until.replace(/-/g, '')}T235959Z` : '';
    return `FREQ=${freq};INTERVAL=${interval}${untilClause}`;
}

export function computeEndTimeOptions(
    startTime: string,
    bookingDate: string,
    settings: any,
    durationOptions: number[],
    slots?: Array<{
        time: string;
        available: boolean;
        availableAccountsCount: number;
        totalAccountsCount?: number;
        reason?: string;
        exceedsOperatingHours?: boolean;
    }>,
): EndTimeOption[] {
    if (!startTime) return [];
    const [sh, sm] = startTime.split(':').map(Number);
    if (isNaN(sh) || isNaN(sm)) return [];

    const startMins = sh * 60 + sm;
    const endH = Number(settings?.slotEndTime?.split(':')[0] || '24');
    const endM = Number(settings?.slotEndTime?.split(':')[1] || '00');
    const closingMins = (endH === 0 && endM === 0) ? 24 * 60 : (endH * 60 + endM);

    const intervals = (durationOptions && durationOptions.length > 0)
        ? [...durationOptions].sort((a, b) => a - b)
        : [30, 60, 90, 120, 150, 180, 210, 240];

    const isTodayBooking = bookingDate ? isSameDay(parseISO(bookingDate), new Date()) : false;
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const intervalStep = settings?.slotIntervalMinutes || 30;

    // Check if the chosen startTime itself has completely finished in the past.
    // If slots are provided and the startTime slot has reason 'Waktu sudah lewat',
    // or if the slot's entire duration ended before now (e.g. startMins + intervalStep <= nowMinutes),
    // then startTime is not ongoing but completely in the past.
    const startSlotData = slots?.find((s) => s.time === startTime);
    const isStartTimeCompletelyPast = isTodayBooking && (
        startSlotData
            ? (!startSlotData.available && (startSlotData.reason === 'Waktu sudah lewat' || startSlotData.reason === 'Waktu sudah terlewat'))
            : (startMins + intervalStep <= nowMinutes)
    );

    const options: EndTimeOption[] = [];
    let encounterBlocker = isStartTimeCompletelyPast;
    let blockerReason = isStartTimeCompletelyPast ? 'Waktu sudah terlewat' : '';

    for (const dur of intervals) {
        const endTotal = startMins + dur;
        const h = Math.floor(endTotal / 60) % 24;
        const m = endTotal % 60;
        const timeStr = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;

        // 1. If an earlier sub-slot was already full/blocked or start time completely past, all subsequent end times are also blocked
        if (encounterBlocker) {
            options.push({
                value: timeStr,
                time: timeStr,
                durationMinutes: dur,
                isUnavailable: true,
                reason: blockerReason || 'Penuh',
            });
            continue;
        }

        // 2. Check if exceeds closing hours or past midnight
        if (endTotal > closingMins || endTotal > 24 * 60) {
            encounterBlocker = true;
            blockerReason = 'Melebihi jam operasional';
            options.push({
                value: timeStr,
                time: timeStr,
                durationMinutes: dur,
                isUnavailable: true,
                reason: blockerReason,
                exceedsOperatingHours: true,
            });
            continue;
        }

        // 3. Check if this specific end time has already elapsed in today's clock
        const isEndTimePast = isTodayBooking && (endTotal <= nowMinutes);
        if (isEndTimePast) {
            options.push({
                value: timeStr,
                time: timeStr,
                durationMinutes: dur,
                isUnavailable: true,
                reason: 'Waktu sudah terlewat',
            });
            continue;
        }

        // 4. Verify all sub-slots from startMins to endTotal for real account conflicts
        let intervalBlocked = false;
        let intervalReason = '';

        let curSlotMins = startMins;
        while (curSlotMins < endTotal) {
            const curH = Math.floor(curSlotMins / 60);
            const curM = curSlotMins % 60;
            const curSlotTime = `${curH.toString().padStart(2, '0')}:${curM.toString().padStart(2, '0')}`;

            if (slots && slots.length > 0) {
                const slotData = slots.find((s) => s.time === curSlotTime);
                if (slotData) {
                    if (slotData.exceedsOperatingHours) {
                        intervalBlocked = true;
                        intervalReason = 'Melebihi jam operasional';
                        break;
                    }
                    if (!slotData.available || slotData.availableAccountsCount === 0) {
                        // Skip if unavailable purely because of 'Waktu sudah lewat' on an ongoing slot
                        const isPastReason = slotData.reason === 'Waktu sudah lewat' || slotData.reason === 'Waktu sudah terlewat';
                        if (!isPastReason) {
                            intervalBlocked = true;
                            intervalReason = slotData.reason || (slotData.totalAccountsCount ? `Penuh (${slotData.totalAccountsCount} akun)` : 'Penuh');
                            break;
                        }
                    }
                }
            }

            curSlotMins += intervalStep;
        }

        if (intervalBlocked) {
            encounterBlocker = true;
            blockerReason = intervalReason;
            options.push({
                value: timeStr,
                time: timeStr,
                durationMinutes: dur,
                isUnavailable: true,
                reason: blockerReason,
            });
        } else {
            options.push({
                value: timeStr,
                time: timeStr,
                durationMinutes: dur,
                isUnavailable: false,
            });
        }
    }

    return options;
}


interface SimpleBookingFormProps {
    /** Called with the created booking id (first occurrence for recurring series). */
    onBookingCreated?: (bookingId: string) => void;
    selectedDate?: string;
    onDateChange?: (date: string) => void;
    /**
     * Fill the date and start time from outside (calendar date, "Jam Kosong" hour).
     * Without a time, the first free start time of that day is picked once its slots load.
     * A new `key` repeats the fill even for the same date.
     */
    prefill?: { date: string; time?: string; key: number };
    /** Called with the start time whenever it changes, so the page can mark it in "Jam Kosong". */
    onStartTimeChange?: (time: string) => void;
    /**
     * Offer the emergency double booking when every account is full. Off for requesters:
     * they contact ICT instead, so nobody books a clash by themselves.
     */
    allowEmergencyDoubleBooking?: boolean;
}

export function SimpleBookingForm({
    onBookingCreated,
    selectedDate,
    onDateChange,
    prefill,
    onStartTimeChange,
    allowEmergencyDoubleBooking = false,
}: SimpleBookingFormProps = {}) {
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [bookingDate, setBookingDate] = useState(selectedDate || '');
    const [startTime, setStartTime] = useState('');
    const [endTime, setEndTime] = useState('');
    const [participantEmails, setParticipantEmails] = useState<string[]>([]);
    const [isRecurring, setIsRecurring] = useState(false);
    const [freq, setFreq] = useState('WEEKLY');
    const [interval, setInterval] = useState(1);
    const [until, setUntil] = useState('');
    const [allowDoubleBooking, setAllowDoubleBooking] = useState(false);

    // Duration is dynamically derived from startTime and endTime
    const duration = useMemo(() => {
        return calculateDuration(startTime, endTime);
    }, [startTime, endTime]);


    useEffect(() => {
        if (selectedDate && selectedDate !== bookingDate) {
            setBookingDate(selectedDate);
        }
    }, [selectedDate]);

    // Reset double booking option when time or date changes
    useEffect(() => {
        setAllowDoubleBooking(false);
    }, [bookingDate, startTime, endTime]);

    const { data: settings } = usePublicZoomSettings();
    const { data: durationOptions = [] } = useDurationOptions();
    const createBooking = useCreateBooking();
    const availability = useCheckAvailability(bookingDate || undefined, startTime || undefined, duration);
    const daySlotsQuery = useDaySlotsAvailability(bookingDate || undefined, duration);
    // End-time options walk the range in sub-slots, so each row must cover exactly one
    // sub-slot. Rows for the chosen duration flagged late sub-slots as past closing time
    // (e.g. 16:00 + 8h) and locked every end time from 17:00 on.
    const subSlotMinutes = settings?.slotIntervalMinutes || DEFAULT_SLOT_INTERVAL_MINUTES;
    const subSlotsQuery = useDaySlotsAvailability(bookingDate || undefined, subSlotMinutes);

    // Current slot details
    const currentSlot = useMemo(() => {
        return daySlotsQuery.data?.slots?.find((s) => s.time === startTime);
    }, [daySlotsQuery.data, startTime]);

    // True when slot is unavailable because all accounts are booked (not because it's past or exceeds closing hours)
    const isAllAccountsFull = useMemo(() => {
        if (!bookingDate || !startTime) return false;
        if (currentSlot?.exceedsOperatingHours) return false;
        if (availability.data && !availability.data.available) return true;
        if (currentSlot && !currentSlot.available) return true;
        return false;
    }, [bookingDate, startTime, currentSlot, availability.data]);

    // Zoom ends a meeting when the next booking on the same account starts. When every account
    // free for this time is booked again right at the end time, say so before it is booked.
    const { data: zoomAccounts } = useZoomAccounts();
    const dayCalendar = useZoomMergedCalendar(bookingDate || undefined, bookingDate || undefined);
    const backToBack = useMemo(() => {
        if (!bookingDate || !startTime || !endTime || !zoomAccounts?.length || !dayCalendar.data) return null;
        const start = toMinutes(startTime);
        const end = toMinutes(endTime);
        if (end <= start) return null;
        const index = indexMergedDays(dayCalendar.data as MergedCalendarDay[]);
        const free = accountAvailability(zoomAccounts, index, bookingDate, start, end - start, { start: 0, end: 24 * 60 }).filter((r) => r.free);
        if (free.length === 0) return null;
        const tight = free.filter((r) => r.until === end).length;
        return { all: tight === free.length, some: tight > 0, end };
    }, [bookingDate, startTime, endTime, zoomAccounts, dayCalendar.data]);

    const totalAccountsCount = currentSlot?.totalAccountsCount || daySlotsQuery.data?.totalAccounts || 10;

    // Build time options based on real-time availability from settings & daySlotsQuery
    const timeOptions: TimeSlotOption[] = useMemo(() => {
        const startH = Number(settings?.slotStartTime?.split(':')[0] || '00');
        const endH = Number(settings?.slotEndTime?.split(':')[0] || '24');
        const interval = settings?.slotIntervalMinutes || 30;

        if (!bookingDate) {
            const opts: TimeSlotOption[] = [];
            let cur = startH * 60;
            const end = endH * 60;
            while (cur < end) {
                const h = Math.floor(cur / 60).toString().padStart(2, '0');
                const m = (cur % 60).toString().padStart(2, '0');
                opts.push({ time: `${h}:${m}` });
                cur += interval;
            }
            return opts;
        }

        const isTodayBooking = isSameDay(parseISO(bookingDate), new Date());
        const now = new Date();
        const nowStr = format(now, 'HH:mm');
        const nowMinutes = now.getHours() * 60 + now.getMinutes();

        if (daySlotsQuery.data?.slots?.length) {
            return daySlotsQuery.data.slots.map((slot) => {
                const isCompletelyPast = isTodayBooking && (slot.endTime ? slot.endTime <= nowStr : slot.time < nowStr);
                const isOngoing = isTodayBooking && slot.time <= nowStr && (slot.endTime ? slot.endTime > nowStr : true);

                return {
                    time: slot.time,
                    isUnavailable: !slot.available || isCompletelyPast,
                    isOngoing: isOngoing && slot.available,
                    availableAccountsCount: isCompletelyPast ? 0 : slot.availableAccountsCount,
                    totalAccountsCount: slot.totalAccountsCount,
                    reason: isCompletelyPast ? 'Waktu sudah terlewat' : slot.reason,
                    exceedsOperatingHours: slot.exceedsOperatingHours,
                };
            });
        }

        // Fallback while loading
        const opts: TimeSlotOption[] = [];
        let cur = startH * 60;
        const end = endH * 60;
        while (cur < end) {
            const h = Math.floor(cur / 60).toString().padStart(2, '0');
            const m = (cur % 60).toString().padStart(2, '0');
            const timeStr = `${h}:${m}`;
            const slotEndMins = cur + interval;
            const isCompletelyPast = isTodayBooking && slotEndMins <= nowMinutes;
            const isOngoing = isTodayBooking && cur <= nowMinutes && slotEndMins > nowMinutes;
            opts.push({
                time: timeStr,
                isUnavailable: isCompletelyPast,
                isOngoing,
                reason: isCompletelyPast ? 'Waktu sudah terlewat' : undefined,
            });
            cur += interval;
        }
        return opts;
    }, [bookingDate, settings, daySlotsQuery.data]);

    // Build dynamic end time options based on startTime & daySlotsQuery
    const endTimeOptions = useMemo(() => {
        return computeEndTimeOptions(
            startTime,
            bookingDate,
            settings,
            durationOptions,
            subSlotsQuery.data?.slots
        );
    }, [startTime, bookingDate, settings, durationOptions, subSlotsQuery.data]);

    const handleStartTimeChange = (newStart: string) => {
        setStartTime(newStart);
        if (!newStart) {
            setEndTime('');
            return;
        }

        const opts = computeEndTimeOptions(
            newStart,
            bookingDate,
            settings,
            durationOptions,
            subSlotsQuery.data?.slots
        );

        // Try candidate with active duration or default +60 mins
        const currentDur = (startTime && endTime) ? calculateDuration(startTime, endTime) : 60;
        const candidateEnd = calculateEndTime(newStart, currentDur > 0 ? currentDur : 60);
        const matchCandidate = opts.find((o) => o.value === candidateEnd);

        if (matchCandidate && !matchCandidate.isUnavailable) {
            setEndTime(candidateEnd);
        } else {
            // If default duration is unavailable, pick the first available option per user preference
            const firstAvailable = opts.find((o) => !o.isUnavailable);
            setEndTime(firstAvailable ? firstAvailable.value : '');
        }
    };

    // Auto-adjust selected endTime if it becomes unavailable after slot data updates
    useEffect(() => {
        if (!startTime || !endTime || !endTimeOptions.length) return;
        const selectedOpt = endTimeOptions.find((o) => o.value === endTime);
        if (selectedOpt && selectedOpt.isUnavailable) {
            const firstAvailable = endTimeOptions.find((o) => !o.isUnavailable);
            setEndTime(firstAvailable ? firstAvailable.value : '');
        }
    }, [endTimeOptions, startTime, endTime]);

    // Filled from outside (calendar date, "Jam Kosong" hour): the date at once, the start time
    // once that day's slots are known, so it lands on a time that is still free.
    const pendingStart = useRef<{ date: string; time?: string } | null>(null);
    const [filled, setFilled] = useState(false);
    useEffect(() => {
        if (!prefill) return;
        pendingStart.current = { date: prefill.date, time: prefill.time };
        setBookingDate(prefill.date);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefill?.key]);
    useEffect(() => {
        const pending = pendingStart.current;
        const day = daySlotsQuery.data;
        if (!pending || bookingDate !== pending.date || !day || (day.date && day.date !== pending.date)) return;
        pendingStart.current = null;
        if (!day.slots?.length) {
            setFilled(true);
            toast.info(day.reason || 'Tanggal ini tidak bisa dibooking. Coba tanggal lain.');
            return;
        }
        const open = timeOptions.filter((o) => !o.isUnavailable);
        // An hour picked as full keeps its time, so the form explains who to call instead of jumping away.
        const asked = pending.time ? timeOptions.find((o) => o.time === pending.time) : undefined;
        const keepFull = asked && asked.isUnavailable && !asked.exceedsOperatingHours && asked.reason !== 'Waktu sudah terlewat';
        const pick = pending.time
            ? (keepFull ? asked : open.find((o) => o.time === pending.time) ?? open.find((o) => o.time > pending.time!))
            : open[0];
        if (pick) {
            handleStartTimeChange(pick.time);
        } else {
            setStartTime('');
            setEndTime('');
            toast.info('Semua jam di tanggal ini sudah penuh atau lewat. Coba tanggal lain.');
        }
        setFilled(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [daySlotsQuery.data, timeOptions, bookingDate]);

    useEffect(() => {
        onStartTimeChange?.(startTime);
    }, [startTime, onStartTimeChange]);

    // If selected startTime exceeds operating hours when duration or date changes
    useEffect(() => {
        if (!startTime || !daySlotsQuery.data?.slots?.length) return;
        const slot = daySlotsQuery.data.slots.find((s) => s.time === startTime);
        if (slot && slot.exceedsOperatingHours) {
            setStartTime('');
            setEndTime('');
            toast.warning(`Jam ${startTime} melebihi batas operasional untuk durasi ${duration} menit. Silakan pilih jam lain.`);
        }
    }, [daySlotsQuery.data, duration]);

    const resetForm = () => {
        setTitle('');
        setDescription('');
        setBookingDate('');
        setStartTime('');
        setEndTime('');
        setParticipantEmails([]);
        setIsRecurring(false);
        setFreq('WEEKLY');
        setInterval(1);
        setUntil('');
        setAllowDoubleBooking(false);
    };

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();

        if (!title.trim()) {
            toast.error('Judul meeting wajib diisi');
            return;
        }
        if (!bookingDate) {
            toast.error('Tanggal wajib dipilih');
            return;
        }
        if (!startTime) {
            toast.error('Jam mulai wajib diisi');
            return;
        }
        if (currentSlot?.exceedsOperatingHours) {
            toast.error(`Jam ${startTime} melebihi batas operasional sistem.`);
            return;
        }
        if ((availability.data?.available === false || isAllAccountsFull) && !allowDoubleBooking) {
            toast.error(`${availability.data?.reason || 'Jam ini tidak tersedia, semua akun Zoom penuh.'} Hubungi ${ICT_ZOOM_HELP_TEXT} untuk dibantu buat Zoom${allowEmergencyDoubleBooking ? ', atau pakai opsi dobel booking' : ''}.`);
            return;
        }

        const computedUntil = isRecurring
            ? (until || format(addDays(parseISO(bookingDate), 30), 'yyyy-MM-dd'))
            : '';

        const validParticipantEmails = participantEmails
            .map((email) => email.trim())
            .filter((email) => email.includes('@'));

        const dto: CreateBookingDto = {
            title: title.trim(),
            description: description.trim() || undefined,
            bookingDate,
            startTime,
            durationMinutes: duration,
            participantEmails: validParticipantEmails.length > 0 ? validParticipantEmails : undefined,
            recurrencePattern: isRecurring ? buildRecurrencePattern(freq, interval, computedUntil) : undefined,
            allowDoubleBooking: allowDoubleBooking ? true : undefined,
        };

        try {
            const result = await createBooking.mutateAsync(dto);
            const count = Array.isArray(result) ? result.length : 1;
            const booking = Array.isArray(result) ? result[0] : result;

            if (allowDoubleBooking || (booking as any)?.isDoubleBooking) {
                toast.success('Meeting berhasil dibuat dalam Mode Dobel Booking (Tanpa Claim Host & Tanpa Rekam).');
            } else {
                toast.success(count > 1 ? `Meeting dibuat — ${count} jadwal berulang.` : 'Meeting berhasil dibuat.');
            }
            resetForm();
            if (booking?.id) onBookingCreated?.(booking.id);
        } catch (error: any) {
            toast.error(error.response?.data?.message || 'Gagal membuat booking. Coba ubah jam dan submit ulang.');
        }
    };

    const availabilityClassName = availability.isLoading
        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
        : availability.data?.available
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
            : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300';

    return (
        <form className="space-y-3.5" onSubmit={handleSubmit}>
            {/* Section 1: Informasi Meeting */}
            <div className="space-y-3 rounded-xl bg-slate-50/50 dark:bg-slate-900/40 p-3 border border-slate-200/60 dark:border-slate-800/60">
                <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-800 dark:text-slate-200" htmlFor="simple-booking-title">
                        Judul meeting <span className="text-rose-500" aria-hidden="true">*</span>
                    </Label>
                    <Input
                        aria-label="Judul"
                        id="simple-booking-title"
                        maxLength={100}
                        minLength={5}
                        onChange={(event) => setTitle(event.target.value)}
                        placeholder="Contoh: Weekly Sync Meeting"
                        value={title}
                        className="h-9 rounded-xl text-xs bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 font-medium"
                    />
                </div>

                <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-slate-600 dark:text-slate-400" htmlFor="simple-booking-description">
                        Deskripsi (Opsional)
                    </Label>
                    <Textarea
                        id="simple-booking-description"
                        maxLength={500}
                        onChange={(event) => setDescription(event.target.value)}
                        placeholder="Agenda meeting..."
                        rows={2}
                        value={description}
                        className="resize-none rounded-xl text-xs bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 min-h-[52px]"
                    />
                </div>
            </div>

            {/* Section 2: Jadwal & Waktu (glows once when a date or hour fills it from outside) */}
            <div
                onAnimationEnd={(e) => { if (e.target === e.currentTarget) setFilled(false); }}
                className={cn("space-y-3 rounded-xl bg-slate-50/50 dark:bg-slate-900/40 p-3 border border-slate-200/60 dark:border-slate-800/60", filled && "zc-filled")}
            >
                {/* Tanggal (1 baris penuh) */}
                <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Tanggal <span className="text-rose-500" aria-hidden="true">*</span>
                    </Label>
                    <ModernDatePicker
                        maxDate={addDays(new Date(), settings?.advanceBookingDays || 30)}
                        minDate={new Date()}
                        onChange={(date) => {
                            const formatted = format(date, 'yyyy-MM-dd');
                            setBookingDate(formatted);
                            onDateChange?.(formatted);
                        }}
                        placeholder="Pilih tanggal"
                        value={bookingDate ? parseISO(bookingDate) : undefined}
                        triggerClassName="h-9 rounded-xl text-xs font-medium w-full"
                    />
                </div>

                {/* Jam Mulai & Jam Selesai Berdampingan */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                        <ZoomTimeSelect
                            label="Jam Mulai *"
                            value={startTime}
                            onChange={(t) => handleStartTimeChange(t)}
                            options={timeOptions}
                            isLoading={daySlotsQuery.isLoading}
                            placeholder="08:00"
                            align="left"
                            dropdownClassName="w-full sm:w-[calc(200%+0.75rem)] min-w-[260px]"
                        />
                    </div>
                    <div>
                        <ZoomEndTimeSelect
                            label="Jam Selesai *"
                            value={endTime}
                            onChange={(val) => setEndTime(val)}
                            options={endTimeOptions}
                            disabled={!startTime}
                            placeholder={startTime ? "Pilih jam selesai" : "Pilih jam mulai dahulu"}
                            align="right"
                            dropdownClassName="w-full sm:w-[calc(200%+0.75rem)] min-w-[260px]"
                        />
                    </div>
                </div>

                {/* Date Availability Summary Badge */}
                {bookingDate && (
                    <div className="text-xs" data-testid="date-availability-summary">
                        {daySlotsQuery.isLoading ? (
                            <div className="flex items-center gap-1.5 text-muted-foreground animate-pulse text-[11px]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Memeriksa ketersediaan jam...</span>
                            </div>
                        ) : daySlotsQuery.data?.isBlocked ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 font-semibold text-[11px]">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Hari Libur / Tanggal Diblokir</span>
                            </div>
                        ) : !daySlotsQuery.data?.isWorkingDay ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 font-semibold text-[11px]">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Akhir Pekan (Di luar hari kerja operasional Zoom)</span>
                            </div>
                        ) : daySlotsQuery.data?.isFullyBooked ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 font-bold text-[11px]">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Semua jam pada tanggal ini penuh terpakai ({daySlotsQuery.data.totalAccounts}/{daySlotsQuery.data.totalAccounts} akun). Hubungi {ICT_ZOOM_HELP_TEXT} untuk dibantu buat Zoom.</span>
                            </div>
                        ) : daySlotsQuery.data ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 font-medium text-[11px]">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                                <span>
                                    <strong className="font-bold">{daySlotsQuery.data.availableSlotsCount}</strong> dari {daySlotsQuery.data.totalSlotsCount} slot waktu tersedia · {daySlotsQuery.data.totalAccounts} akun Zoom aktif
                                </span>
                            </div>
                        ) : null}
                    </div>
                )}

                {/* Unified Meeting Time & Availability Feedback */}
                {startTime && (
                    <div className={cn(
                        "rounded-xl border p-2.5 text-xs transition-all space-y-1.5 shadow-2xs",
                        bookingDate && !isAllAccountsFull && availability.data?.available
                            ? "bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-800/40 text-emerald-950 dark:text-emerald-100"
                            : bookingDate && !isAllAccountsFull && availability.data?.available === false
                                ? "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/80 dark:border-rose-800/40 text-rose-950 dark:text-rose-100"
                                : bookingDate && !isAllAccountsFull && availability.isError
                                    ? "bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-800/40 text-amber-950 dark:text-amber-100"
                                    : "bg-blue-50/70 dark:bg-blue-950/20 border-blue-200/80 dark:border-blue-800/40 text-blue-950 dark:text-blue-100"
                    )}>
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-600 dark:text-slate-400">Waktu meeting:</span>
                            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                {startTime}–{endTime || calculateEndTime(startTime, duration)} WIB <span className="text-[11px] font-normal text-muted-foreground">({formatDurationLabel(duration)})</span>
                            </span>
                        </div>
                        {bookingDate && !isAllAccountsFull && (
                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200/60 dark:border-slate-700/60 font-medium">
                                {availability.isLoading ? (
                                    <><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" /><span className="text-muted-foreground">Mengecek ketersediaan...</span></>
                                ) : availability.isError ? (
                                    <><AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" /><span className="font-semibold text-amber-700 dark:text-amber-300">Gagal mengecek ketersediaan jam</span></>
                                ) : availability.data?.available ? (
                                    <><CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /><span className="font-semibold text-emerald-700 dark:text-emerald-300">Jam ini tersedia</span></>
                                ) : (
                                    <><XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" /><span className="font-semibold text-rose-700 dark:text-rose-300">{availability.data?.reason || 'Jam ini tidak tersedia'}</span></>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Zoom ends on its own when the same account is booked right after */}
                {startTime && endTime && !isAllAccountsFull && (
                    <div
                        data-testid="zoom-auto-end-warning"
                        className={cn(
                            "zc-badge-pop flex items-start gap-2 rounded-xl border p-2.5 text-[11px] leading-relaxed",
                            backToBack?.all
                                ? "border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100"
                                : "border-slate-200/80 bg-white/60 text-slate-600 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300"
                        )}
                    >
                        <TimerOff className={cn("h-3.5 w-3.5 shrink-0 mt-0.5", backToBack?.all ? "text-amber-600 dark:text-amber-400" : "text-slate-400")} aria-hidden="true" />
                        {backToBack?.all ? (
                            <p>
                                <strong className="font-semibold">Zoom akan berhenti otomatis tepat {formatClock(backToBack.end)}.</strong>{' '}
                                Semua akun yang masih kosong sudah dibooking orang lain mulai jam itu, jadi meeting tidak bisa molor. Pilih jam selesai yang cukup, atau jam lain.
                            </p>
                        ) : (
                            <p>
                                Zoom berhenti otomatis di jam selesai kalau akun yang sama sudah dibooking orang lain setelahnya. Beri sedikit waktu lebih kalau meeting bisa molor.
                            </p>
                        )}
                    </div>
                )}

                {/* 1607 Admin Alert & Emergency Double Booking when all accounts are full */}
                {isAllAccountsFull && (
                    <div className="space-y-2.5 pt-0.5">
                        {/* Admin 1607 Alert Banner */}
                        <div
                            data-testid="admin-1607-alert"
                            className="rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200 space-y-2 shadow-2xs"
                        >
                            <div className="flex items-start gap-2">
                                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                                <div className="space-y-1 flex-1">
                                    <p className="font-bold text-xs leading-tight text-rose-950 dark:text-rose-100">
                                        Semua akun Zoom penuh di jam ini
                                    </p>
                                    <p className="text-[11px] leading-relaxed text-rose-800 dark:text-rose-300">
                                        Jam <strong>{startTime}</strong> pada <strong>{format(parseISO(bookingDate), 'd MMMM yyyy', { locale: idLocale })}</strong> sudah terpakai di seluruh {totalAccountsCount} akun. Hubungi ICT, nanti dibantu buatkan Zoom.
                                    </p>
                                    <div className="pt-0.5">
                                        <span className="zc-badge-pop inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-600 text-white font-bold text-[11px] shadow-2xs">
                                            <Phone className="h-3 w-3" aria-hidden="true" />
                                            Hubungi ICT di {ICT_ZOOM_HELP.extension} ({ICT_ZOOM_HELP.name})
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Emergency Double Booking Option (not for requesters) */}
                        {allowEmergencyDoubleBooking && (
                        <div
                            data-testid="emergency-double-booking-card"
                            className={cn(
                                "rounded-xl border transition-all p-3 text-xs space-y-2",
                                allowDoubleBooking
                                    ? "border-amber-400 bg-amber-50/90 dark:border-amber-700 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 ring-2 ring-amber-500/20"
                                    : "border-amber-200/80 bg-amber-50/50 dark:border-amber-900/40 dark:bg-amber-950/20 text-amber-900 dark:text-amber-300"
                            )}
                        >
                            <label className="flex items-start gap-2 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    data-testid="allow-double-booking-checkbox"
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                    checked={allowDoubleBooking}
                                    onChange={(e) => setAllowDoubleBooking(e.target.checked)}
                                />
                                <div className="space-y-0.5">
                                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                                        Gunakan Opsi Dobel Booking Darurat
                                    </span>
                                    <span className="text-[11px] text-muted-foreground block">
                                        Pilihan akhir untuk tetap mengadakan meeting saat seluruh akun penuh.
                                    </span>
                                </div>
                            </label>
                            <div className="pl-5.5 space-y-1 text-[11px] leading-relaxed border-t border-amber-200/60 dark:border-amber-900/40 pt-2 text-slate-600 dark:text-slate-400">
                                <p className="font-semibold text-rose-600 dark:text-rose-400">
                                    ⛔ Tidak bisa claim host & tidak bisa merekam meeting.
                                </p>
                                <p className="text-[10px] text-muted-foreground">
                                    Peserta tetap dapat bergabung dan berbicara normal.
                                </p>
                            </div>
                        </div>
                        )}
                    </div>
                )}
            </div>

            {/* Section 3: Opsi Tambahan */}
            <div className="space-y-3 rounded-xl bg-slate-50/50 dark:bg-slate-900/40 p-3 border border-slate-200/60 dark:border-slate-800/60">
                <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-slate-600 dark:text-slate-400" htmlFor="simple-booking-participants">
                        Peserta (Opsional)
                    </Label>
                    <ZoomParticipantPicker
                        id="simple-booking-participants"
                        value={participantEmails}
                        onChange={setParticipantEmails}
                    />
                </div>

                <SimpleRecurringField
                    freq={freq}
                    interval={interval}
                    isRecurring={isRecurring}
                    setFreq={setFreq}
                    setInterval={setInterval}
                    setIsRecurring={setIsRecurring}
                    setUntil={setUntil}
                    until={until}
                />
            </div>

            <Button
                className={cn(
                    "group mt-2 w-full rounded-xl h-10 font-semibold shadow-xs transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer",
                    allowDoubleBooking && "bg-amber-600 hover:bg-amber-700 text-white"
                )}
                disabled={
                    createBooking.isPending ||
                    ((availability.data?.available === false || isAllAccountsFull) && !allowDoubleBooking) ||
                    (!!currentSlot?.exceedsOperatingHours)
                }
                type="submit"
            >
                {createBooking.isPending
                    ? 'Membuat...'
                    : allowDoubleBooking
                        ? 'Buat meeting (Mode Dobel Booking)'
                        : 'Buat meeting'}
                {!createBooking.isPending && (
                    <span className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/15 transition-transform duration-200 group-hover:translate-x-0.5">
                        <Video className="h-3 w-3" aria-hidden="true" />
                    </span>
                )}
            </Button>
        </form>
    );
}

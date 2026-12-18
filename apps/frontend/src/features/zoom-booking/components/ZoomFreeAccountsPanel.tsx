import { useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { DashEmpty, DashPanel, DashSkeletonList, cssVars } from '@/features/dashboard/components/DashboardParts';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import { useZoomMergedCalendar, type MergedCalendarDay } from '../hooks';
import {
    accountAvailability,
    formatClock,
    fromMinutes,
    indexMergedDays,
    nextSlotStart,
    toMinutes,
    type TimeWindow,
} from '../utils/scheduleMatrix';

const DEFAULT_COLOR = '#8E8E93';
const DEFAULT_DURATION = 60;
const FALLBACK_DURATIONS = [30, 60, 90, 120];

export interface FreeSlotDefault {
    date: string;
    minute: number;
}

/** Today at the next slot, or tomorrow's first slot once today's window has closed. */
export function defaultFreeSlot(now: Date, window: TimeWindow, step: number): FreeSlotDefault {
    const next = nextSlotStart(now.getHours() * 60 + now.getMinutes(), window, step);
    if (next !== null) return { date: format(now, 'yyyy-MM-dd'), minute: next };
    return { date: format(addDays(now, 1), 'yyyy-MM-dd'), minute: window.start };
}

function durationLabel(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h && m) return `${h} jam ${m} menit`;
    return h ? `${h} jam` : `${m} menit`;
}

interface ZoomFreeAccountsPanelProps {
    accounts: ZoomAccount[];
    /** Booking window from settings: start times offered and "until closing". */
    bookingWindow: TimeWindow;
    step: number;
    durations?: number[];
    now: Date;
    canBook: boolean;
    onBook: (accountId: string, date: string, time: string, durationMinutes: number) => void;
}

/** "Cari akun kosong": pick a date, start and length; lists the accounts free for it. */
export function ZoomFreeAccountsPanel({ accounts, bookingWindow, step, durations, now, canBook, onBook }: ZoomFreeAccountsPanelProps) {
    const initial = useMemo(() => defaultFreeSlot(now, bookingWindow, step), []); // eslint-disable-line react-hooks/exhaustive-deps
    const [date, setDate] = useState(initial.date);
    const [startTime, setStartTime] = useState(fromMinutes(initial.minute));
    const [duration, setDuration] = useState(DEFAULT_DURATION);
    const [showBusy, setShowBusy] = useState(false);

    const { data, isLoading } = useZoomMergedCalendar(date, date);
    const index = useMemo(() => indexMergedDays(data as MergedCalendarDay[] | undefined), [data]);
    const day = index.days.get(date);

    const times = useMemo(() => {
        const list: string[] = [];
        for (let m = bookingWindow.start; m + step <= bookingWindow.end; m += step) list.push(fromMinutes(m));
        return list;
    }, [bookingWindow, step]);
    const durationList = (durations?.length ? durations : FALLBACK_DURATIONS).slice().sort((a, b) => a - b);

    const start = toMinutes(startTime);
    const isPast = parseISO(`${date}T${startTime}`) < now;
    const tooLate = start + duration > bookingWindow.end;
    const rows = useMemo(
        () => accountAvailability(accounts, index, date, start, duration, bookingWindow),
        [accounts, index, date, start, duration, bookingWindow],
    );
    const free = rows.filter((r) => r.free);
    const busy = rows.filter((r) => !r.free);

    let notice: string | null = null;
    if (day?.isBlocked) notice = 'Tanggal ini diblokir untuk booking.';
    else if (day && !day.isWorkingDay) notice = 'Tanggal ini bukan hari kerja Zoom.';
    else if (isPast) notice = 'Jam itu sudah lewat. Pilih jam lain.';
    else if (tooLate) notice = `Meeting harus selesai sebelum ${formatClock(bookingWindow.end)}.`;

    return (
        <DashPanel title="Cari akun kosong" className="zfa">
            <div className="zfa-form">
                <ModernDatePicker value={parseISO(date)} onChange={(d) => setDate(format(d, 'yyyy-MM-dd'))}
                    minDate={new Date(now.getFullYear(), now.getMonth(), now.getDate())} triggerClassName="zfa-date" />
                <div className="zfa-pair">
                    <Select value={startTime} onValueChange={setStartTime}>
                        <SelectTrigger className="h-8 text-sm" aria-label="Jam mulai"><SelectValue /></SelectTrigger>
                        <SelectContent>{times.map((t) => <SelectItem key={t} value={t}>{t.replace(':', '.')}</SelectItem>)}</SelectContent>
                    </Select>
                    <Select value={String(duration)} onValueChange={(v) => setDuration(Number(v))}>
                        <SelectTrigger className="h-8 text-sm" aria-label="Durasi"><SelectValue /></SelectTrigger>
                        <SelectContent>{durationList.map((d) => <SelectItem key={d} value={String(d)}>{durationLabel(d)}</SelectItem>)}</SelectContent>
                    </Select>
                </div>
            </div>
            {isLoading ? <DashSkeletonList rows={3} /> : notice ? <DashEmpty>{notice}</DashEmpty> : (
                <>
                    <p className="zfa-sum" aria-live="polite">
                        {free.length === 0 ? 'Semua akun terpakai di jam ini.' : `${free.length} dari ${accounts.length} akun kosong`}
                    </p>
                    <div className="zfa-list">
                        {free.map(({ account, until }) => (
                            <div key={account.id} className="zfa-row" style={cssVars({ '--c': account.colorHex || DEFAULT_COLOR })}>
                                <i aria-hidden="true" />
                                <div className="grow1">
                                    <b>{formatZoomAccountName(account.name)}</b>
                                    <small>{until >= bookingWindow.end ? 'Kosong sampai tutup' : `Kosong sampai ${formatClock(until)}`}</small>
                                </div>
                                {canBook && (
                                    <Button variant="soft" size="sm" onClick={() => onBook(account.id, date, startTime, duration)}
                                        aria-label={`Booking ${account.name} jam ${startTime.replace(':', '.')}`}>Book</Button>
                                )}
                            </div>
                        ))}
                    </div>
                    {busy.length > 0 && (
                        <button type="button" className="idesk-text-link zfa-more" aria-expanded={showBusy} onClick={() => setShowBusy((v) => !v)}>
                            {showBusy ? 'Sembunyikan akun terpakai' : `${busy.length} akun terpakai`}
                        </button>
                    )}
                    {showBusy && (
                        <div className="zfa-list is-busy">
                            {busy.map(({ account, until, conflict }) => (
                                <div key={account.id} className="zfa-row" style={cssVars({ '--c': account.colorHex || DEFAULT_COLOR })}>
                                    <i aria-hidden="true" />
                                    <div className="grow1">
                                        <b>{formatZoomAccountName(account.name)}</b>
                                        <small>Terpakai sampai {formatClock(until)}{conflict ? ` · ${conflict.title}` : ''}</small>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </DashPanel>
    );
}

import { useCallback, useState, type CSSProperties, type MouseEvent } from 'react';
import { format, isBefore, isSameDay, startOfDay } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import {
    accountDayLoad,
    bookingsOf,
    earliestBookable,
    formatClock,
    formatDuration,
    fractionOf,
    freeWindows,
    fromMinutes,
    lengthFor,
    type MatrixIndex,
    type TimeWindow,
} from '../utils/scheduleMatrix';
import { FALLBACK_ACCOUNT_COLOR } from './ZoomBlockTooltip';
import { ZoomCellPopover, type CellPopoverData } from './ZoomCellPopover';
import './zoom-matrix.css';

const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export interface ZoomOccupancyGridProps {
    days: Date[];
    index: MatrixIndex;
    accounts: ZoomAccount[];
    /** Hours drawn in the mini timeline of each week cell. */
    window: TimeWindow;
    /** Hours the settings allow booking in. */
    bookingWindow: TimeWindow;
    step: number;
    now: Date;
    canBook: boolean;
    onlyMine: boolean;
    /** Month view has narrow columns, so cells show the count only. */
    compact: boolean;
    /** A booking just made here; its cell pulses once. */
    highlightId?: string | null;
    onOpenDay: (day: Date) => void;
    onOpenBooking: (bookingId: string) => void;
    onBook: (accountId: string, date: string, time: string, durationMinutes?: number) => void;
}

/**
 * Week or month at a glance: how full each account is per day.
 * An empty cell books that account and day straight away; a cell with meetings opens a small card with
 * the meetings, the free hours to book, and a link to the hour view. Day headers open the hour view.
 */
export function ZoomOccupancyGrid(props: ZoomOccupancyGridProps) {
    const { days, index, accounts, window, bookingWindow, step, now, canBook, onlyMine, compact, highlightId, onOpenDay, onOpenBooking, onBook } = props;
    const today = startOfDay(now);
    const nowMinute = now.getHours() * 60 + now.getMinutes();
    const [open, setOpen] = useState<(CellPopoverData & { key: string }) | null>(null);
    const close = useCallback(() => setOpen(null), []);
    const style = { gridTemplateColumns: `var(--zo-label) repeat(${days.length}, minmax(var(--zo-col), 1fr))` } as CSSProperties;

    /** What a click on this cell can do. */
    const cellState = (account: ZoomAccount, d: Date) => {
        const key = format(d, 'yyyy-MM-dd');
        const info = index.days.get(key);
        const bookings = bookingsOf(index, account.id, key);
        const from = earliestBookable(bookingWindow, step, isSameDay(d, today), nowMinute);
        let reason: CellPopoverData['reason'] = isBefore(d, today) ? 'past'
            : info?.isBlocked ? 'blocked'
                : info && !info.isWorkingDay ? 'off'
                    : !canBook ? 'no-access'
                        : from === null ? 'past' : undefined;
        const free = reason || from === null ? [] : freeWindows(bookings, bookingWindow, from, step);
        if (!reason && free.length === 0) reason = 'full';
        return { key, info, bookings, free, reason };
    };

    const handleCell = (e: MouseEvent<HTMLButtonElement>, account: ZoomAccount, d: Date) => {
        const state = cellState(account, d);
        const openKey = `${account.id}|${state.key}`;
        if (open?.key === openKey) { setOpen(null); return; }
        // Nothing booked and something free: straight to the form, first free time, prefilled.
        if (state.bookings.length === 0 && !state.reason) {
            const gap = state.free[0];
            setOpen(null);
            onBook(account.id, state.key, fromMinutes(gap.start), lengthFor(gap, step));
            return;
        }
        setOpen({ key: openKey, account, day: d, bookings: state.bookings, free: state.free, reason: state.reason, rect: e.currentTarget.getBoundingClientRect() });
    };

    return (
        <div className={cn('zo', compact && 'is-compact')}>
            <div className="zo-scroll">
                <div className="zo-grid" role="group" aria-label="Seberapa penuh tiap akun Zoom per hari" style={style}>
                    <div className="zo-row">
                        <div className="zo-corner">Akun</div>
                        {days.map((d) => (
                            <button key={d.toISOString()} type="button" onClick={() => onOpenDay(d)}
                                className={cn('zo-day', isSameDay(d, today) && 'is-today', isBefore(d, today) && 'is-past')}
                                title={`Lihat jadwal per jam, ${format(d, 'EEEE d MMMM', { locale: idLocale })}`}>
                                <small>{WEEKDAY_SHORT[d.getDay()]}</small>
                                <b>{format(d, 'd')}</b>
                            </button>
                        ))}
                    </div>
                    {accounts.map((account) => {
                        const color = account.colorHex || FALLBACK_ACCOUNT_COLOR;
                        return (
                            <div key={account.id} className="zo-row">
                                <div className="zo-label" style={{ ['--c' as string]: color }} title={account.name}>
                                    <i aria-hidden="true" /><span>{formatZoomAccountName(account.name)}</span>
                                </div>
                                {days.map((d) => {
                                    const state = cellState(account, d);
                                    const { key, info, bookings } = state;
                                    const load = accountDayLoad(index, account.id, key, window);
                                    const mine = bookings.filter((b) => b.isMine).length;
                                    const when = format(d, 'EEEE d MMMM', { locale: idLocale });
                                    const quickBook = bookings.length === 0 && !state.reason;
                                    const label = info?.isBlocked ? `${account.name}, ${when}: diblokir`
                                        : quickBook ? `${account.name}, ${when}: kosong. Klik untuk booking mulai ${formatClock(state.free[0].start)}`
                                            : load.count === 0 ? `${account.name}, ${when}: kosong`
                                                : `${account.name}, ${when}: ${load.count} meeting, ${formatDuration(load.minutes)} terpakai. Klik untuk melihat jadwal dan jam kosong`;
                                    // Shade grows with how much of the day is booked; never lighter than a hint once anything is.
                                    const shade = load.count === 0 ? 0 : Math.round(12 + load.fraction * 58);
                                    const cellKey = `${account.id}|${key}`;
                                    const isNew = Boolean(highlightId) && bookings.some((b) => b.id === highlightId);
                                    return (
                                        <button key={key} type="button" aria-label={label} title={label}
                                            aria-haspopup={quickBook ? undefined : 'dialog'} aria-expanded={quickBook ? undefined : open?.key === cellKey}
                                            data-testid={`occupancy-${account.id}-${key}`}
                                            className={cn('zo-cell', isSameDay(d, today) && 'is-today', isBefore(d, today) && 'is-past',
                                                info?.isBlocked && 'is-blocked', onlyMine && mine === 0 && load.count > 0 && 'is-dim',
                                                quickBook && 'is-quick', open?.key === cellKey && 'is-open', isNew && 'is-new')}
                                            style={{ ['--c' as string]: color, ['--shade' as string]: `${shade}%` }}
                                            onClick={(e) => handleCell(e, account, d)}>
                                            {load.count > 0 ? (
                                                <>
                                                    <b>{onlyMine ? mine : load.count}</b>
                                                    {!compact && <small>{formatDuration(load.minutes)}</small>}
                                                    {!compact && (
                                                        <span className="zo-mini" aria-hidden="true">
                                                            {bookings.map((b) => {
                                                                const l = fractionOf(b.start, window);
                                                                const r = fractionOf(b.end, window);
                                                                return r > l ? <i key={b.id} style={{ left: `${l * 100}%`, width: `${(r - l) * 100}%` }} /> : null;
                                                            })}
                                                        </span>
                                                    )}
                                                </>
                                            ) : quickBook ? <Plus className="zo-plus" aria-hidden="true" /> : null}
                                        </button>
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            </div>
            <ZoomCellPopover data={open} step={step} onClose={close}
                onBook={(accountId, day, start, duration) => { setOpen(null); onBook(accountId, format(day, 'yyyy-MM-dd'), fromMinutes(start), duration); }}
                onOpenBooking={(id) => { setOpen(null); onOpenBooking(id); }}
                onOpenDay={(day) => { setOpen(null); onOpenDay(day); }} />
        </div>
    );
}

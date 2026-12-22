import { useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { format, isBefore, isSameDay, startOfDay } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Ban, CalendarOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import {
    bookingMatches,
    bookingsOf,
    formatClock,
    fractionOf,
    fromMinutes,
    minuteAtFraction,
    type MatrixBooking,
    type MatrixIndex,
    type TimeWindow,
} from '../utils/scheduleMatrix';
import { FALLBACK_ACCOUNT_COLOR, ZoomBlockTooltip, type BlockTip } from './ZoomBlockTooltip';
import './zoom-matrix.css';

/** What a click on an empty hour books, when it fits. */
const DEFAULT_LENGTH = 60;

export interface ZoomDayTimelineProps {
    date: Date;
    index: MatrixIndex;
    accounts: ZoomAccount[];
    /** Whole hours drawn as columns. */
    window: TimeWindow;
    /** Hours the settings allow booking in; clicks outside it do nothing. */
    bookingWindow: TimeWindow;
    step: number;
    now: Date;
    canBook: boolean;
    /** Dims blocks whose title, booker and account don't match. */
    query: string;
    /** Dims everyone else's blocks. */
    onlyMine: boolean;
    onOpenBooking: (bookingId: string) => void;
    onBook: (accountId: string, date: string, time: string, durationMinutes?: number) => void;
    /** A booking just made; its block pulses once. */
    highlightId?: string | null;
}

/** One day: every Zoom account is a row, every hour a labelled column, each meeting a block that says its time. */
export function ZoomDayTimeline(props: ZoomDayTimelineProps) {
    const { date, index, accounts, window, bookingWindow, now, canBook } = props;
    const [tip, setTip] = useState<BlockTip | null>(null);
    const key = format(date, 'yyyy-MM-dd');
    const info = index.days.get(key);
    const blocked = Boolean(info?.isBlocked);
    const offDay = info ? !info.isWorkingDay : false;
    const isToday = isSameDay(date, now);
    const isPastDay = isBefore(date, startOfDay(now));
    const nowMinute = now.getHours() * 60 + now.getMinutes();

    const hours: number[] = [];
    for (let m = window.start; m < window.end; m += 60) hours.push(m);
    const pastFraction = isPastDay ? 1 : isToday ? fractionOf(nowMinute, window) : 0;
    const closedBefore = fractionOf(bookingWindow.start, window);
    const closedAfter = 1 - fractionOf(bookingWindow.end, window);
    const bookable = canBook && !blocked && !offDay && !isPastDay;

    const gridStyle = {
        gridTemplateColumns: `var(--zt-label) repeat(${hours.length}, minmax(var(--zt-hour), 1fr))`,
        ['--zt-hours' as string]: hours.length,
    } as CSSProperties;

    return (
        <div className="zt">
            {(blocked || offDay) && (
                <p className={cn('zt-note', blocked && 'is-blocked')} role="status">
                    {blocked ? <Ban aria-hidden="true" /> : <CalendarOff aria-hidden="true" />}
                    {blocked ? 'Tanggal ini diblokir admin, jadi tidak bisa booking.' : 'Hari ini bukan hari kerja, jadi tidak bisa booking.'}
                </p>
            )}
            <div className="zt-scroll" onScroll={tip ? () => setTip(null) : undefined}>
                <div className="zt-grid" role="grid" aria-label={`Jadwal semua akun Zoom, ${format(date, 'EEEE d MMMM yyyy', { locale: idLocale })}`}
                    aria-rowcount={accounts.length + 1} style={gridStyle}>
                    <div className="zt-row zt-head" role="row">
                        <div className="zt-corner" role="columnheader">Akun</div>
                        {hours.map((m) => (
                            <div key={m} role="columnheader" className={cn('zt-hour', isToday && m + 60 <= nowMinute && 'is-past', isToday && m <= nowMinute && nowMinute < m + 60 && 'is-now')}>
                                {formatClock(m)}
                            </div>
                        ))}
                    </div>
                    {accounts.map((account) => (
                        <AccountRow key={account.id} {...props} account={account} dateKey={key} bookable={bookable}
                            blocked={blocked} offDay={offDay} isToday={isToday} nowMinute={nowMinute}
                            pastFraction={pastFraction} closedBefore={closedBefore} closedAfter={closedAfter}
                            onTip={(booking, rect) => setTip(booking && rect ? { booking, account, rect } : null)} />
                    ))}
                </div>
            </div>
            <ZoomBlockTooltip tip={tip} />
        </div>
    );
}

interface AccountRowProps extends ZoomDayTimelineProps {
    account: ZoomAccount;
    dateKey: string;
    bookable: boolean;
    blocked: boolean;
    offDay: boolean;
    isToday: boolean;
    nowMinute: number;
    pastFraction: number;
    closedBefore: number;
    closedAfter: number;
    onTip: (booking: MatrixBooking | null, rect?: DOMRect) => void;
}

function AccountRow({
    account, dateKey, index, window, bookingWindow, step, query, onlyMine, bookable, blocked, offDay,
    isToday, nowMinute, pastFraction, closedBefore, closedAfter, onOpenBooking, onBook, onTip, highlightId,
}: AccountRowProps) {
    const [hoverMinute, setHoverMinute] = useState<number | null>(null);
    const bookings = bookingsOf(index, account.id, dateKey);
    const color = account.colorHex || FALLBACK_ACCOUNT_COLOR;
    const name = formatZoomAccountName(account.name);

    /** The free slot under the pointer, or null where a click would not book. */
    const slotAt = (e: MouseEvent<HTMLDivElement>): number | null => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width === 0) return null;
        const minute = minuteAtFraction((e.clientX - rect.left) / rect.width, window, step);
        if (minute < bookingWindow.start || minute + step > bookingWindow.end) return null;
        if (isToday && minute + step <= nowMinute) return null;
        if (bookings.some((b) => b.start < minute + step && b.end > minute)) return null;
        return minute;
    };

    const handleClick = (e: MouseEvent<HTMLDivElement>) => {
        if (!bookable) return;
        const minute = slotAt(e);
        if (minute !== null) onBook(account.id, dateKey, fromMinutes(minute), lengthAt(minute));
    };

    /** An hour, or less when the next meeting or closing time comes sooner. */
    const lengthAt = (minute: number): number => {
        const limit = Math.min(bookingWindow.end, ...bookings.filter((b) => b.start >= minute + step).map((b) => b.start));
        return Math.max(step, Math.min(DEFAULT_LENGTH, Math.floor((limit - minute) / step) * step));
    };

    // Keyboard: Enter books the next free slot of this row.
    const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
        if (!bookable || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        const first = Math.max(bookingWindow.start, isToday ? Math.ceil(nowMinute / step) * step : bookingWindow.start);
        for (let m = first; m + step <= bookingWindow.end; m += step) {
            if (!bookings.some((b) => b.start < m + step && b.end > m)) {
                onBook(account.id, dateKey, fromMinutes(m), lengthAt(m));
                return;
            }
        }
    };

    const list = bookings.map((b) => `${formatClock(b.start)} sampai ${formatClock(b.end)} ${b.title}`).join('; ');
    const label = blocked ? `${account.name}: tanggal diblokir`
        : bookings.length === 0 ? `${account.name}: kosong seharian`
            : `${account.name}: ${bookings.length} meeting. ${list}`;
    const ghost = bookable && hoverMinute !== null ? hoverMinute : null;
    const span = window.end - window.start;

    return (
        <div className="zt-row" role="row" data-testid={`timeline-row-${account.id}`}>
            <div className="zt-label" role="rowheader" style={{ ['--c' as string]: color }} title={account.name}>
                <i aria-hidden="true" />
                <span className="zt-name">{name}</span>
                {bookings.length > 0 && <small>{bookings.length}</small>}
            </div>
            <div
                role="gridcell"
                tabIndex={0}
                aria-label={label}
                data-testid={`timeline-track-${account.id}`}
                className={cn('zt-track', bookable && 'is-bookable', blocked && 'is-blocked', offDay && 'is-off')}
                onClick={handleClick}
                onKeyDown={handleKey}
                onMouseMove={bookable ? (e) => setHoverMinute(slotAt(e)) : undefined}
                onMouseLeave={() => setHoverMinute(null)}
            >
                {closedBefore > 0 && <span className="zt-closed" style={{ left: 0, width: `${closedBefore * 100}%` }} aria-hidden="true" />}
                {closedAfter > 0 && <span className="zt-closed" style={{ right: 0, width: `${closedAfter * 100}%` }} aria-hidden="true" />}
                {pastFraction > 0 && <span className="zt-past" style={{ width: `${pastFraction * 100}%` }} aria-hidden="true" />}
                {bookings.map((b) => (
                    <TimelineBlock key={b.id} booking={b} color={color} window={window} isNew={b.id === highlightId}
                        dim={(onlyMine && !b.isMine) || !bookingMatches(b, account.name, query)}
                        onOpen={onOpenBooking} onTip={onTip} />
                ))}
                {ghost !== null && (
                    <span className="zt-ghost" aria-hidden="true"
                        style={{ left: `${fractionOf(ghost, window) * 100}%`, width: `${(lengthAt(ghost) / span) * 100}%`, ['--c' as string]: color }}>
                        <em><span className="zt-ghost-verb">Book </span>{formatClock(ghost)}</em>
                    </span>
                )}
                {isToday && pastFraction > 0 && pastFraction < 1 && (
                    <span className="zt-now" style={{ left: `${pastFraction * 100}%` }} aria-hidden="true" />
                )}
            </div>
        </div>
    );
}

function TimelineBlock({ booking, color, window, dim, isNew, onOpen, onTip }: {
    booking: MatrixBooking; color: string; window: TimeWindow; dim: boolean; isNew?: boolean;
    onOpen: (id: string) => void; onTip: (booking: MatrixBooking | null, rect?: DOMRect) => void;
}) {
    const left = fractionOf(booking.start, window);
    const right = fractionOf(booking.end, window);
    if (right <= left) return null;
    const style = { left: `${left * 100}%`, width: `${(right - left) * 100}%`, ['--c' as string]: color } as CSSProperties;
    return (
        <button type="button" className={cn('zt-block', booking.isMine && 'is-mine', dim && 'is-dim', isNew && 'is-new')} style={style}
            data-testid="timeline-block" data-mine={booking.isMine ? 'true' : undefined} tabIndex={-1} aria-hidden="true"
            onMouseEnter={(e) => onTip(booking, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => onTip(null)}
            onClick={(e) => { e.stopPropagation(); onTip(null); onOpen(booking.id); }}>
            <em><b>{formatClock(booking.start)}</b><span className="zt-to">–{formatClock(booking.end)}</span></em>
            <span className="zt-title">{booking.title}</span>
        </button>
    );
}

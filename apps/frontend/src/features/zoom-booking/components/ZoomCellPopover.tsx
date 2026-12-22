import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { ArrowRight, Ban, CalendarOff, Clock, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import { formatClock, formatDuration, lengthFor, type MatrixBooking, type TimeWindow } from '../utils/scheduleMatrix';
import { FALLBACK_ACCOUNT_COLOR } from './ZoomBlockTooltip';

export interface CellPopoverData {
    account: ZoomAccount;
    day: Date;
    bookings: MatrixBooking[];
    /** Free gaps that can still be booked; empty when the day is past, blocked or full. */
    free: TimeWindow[];
    /** Why nothing can be booked, when that is the case. */
    reason?: 'past' | 'blocked' | 'off' | 'full' | 'no-access';
    rect: DOMRect;
}

export interface ZoomCellPopoverProps {
    data: CellPopoverData | null;
    step: number;
    onClose: () => void;
    onBook: (accountId: string, day: Date, start: number, durationMinutes: number) => void;
    onOpenBooking: (bookingId: string) => void;
    onOpenDay: (day: Date) => void;
}

const WIDTH = 300;
const EDGE = 8;
const GAP = 6;
const SHEET_BELOW = 640;
const MAX_FREE = 6;

const REASON_TEXT: Record<NonNullable<CellPopoverData['reason']>, string> = {
    past: 'Tanggal ini sudah lewat.',
    blocked: 'Tanggal ini diblokir admin.',
    off: 'Bukan hari kerja.',
    full: 'Akun ini penuh di jam booking.',
    'no-access': 'Anda belum punya akses booking Zoom.',
};

/** Small card over a cell: that account's meetings that day, free gaps to book, and a way into the hour view. */
export function ZoomCellPopover({ data, step, onClose, onBook, onOpenBooking, onOpenDay }: ZoomCellPopoverProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ style: CSSProperties; above: boolean; sheet: boolean } | null>(null);

    useLayoutEffect(() => {
        if (!data) { setPos(null); return; }
        const sheet = globalThis.innerWidth < SHEET_BELOW;
        if (sheet) { setPos({ style: {}, above: false, sheet }); return; }
        const height = ref.current?.offsetHeight ?? 260;
        const { rect } = data;
        const left = Math.min(Math.max(rect.left + rect.width / 2 - WIDTH / 2, EDGE), globalThis.innerWidth - WIDTH - EDGE);
        const above = rect.bottom + GAP + height > globalThis.innerHeight - EDGE && rect.top - GAP - height > EDGE;
        const top = above ? rect.top - GAP - height : rect.bottom + GAP;
        const originX = Math.min(Math.max(rect.left + rect.width / 2 - left, 16), WIDTH - 16);
        setPos({ style: { left, top, transformOrigin: `${originX}px ${above ? '100%' : '0'}` }, above, sheet });
    }, [data]);

    useEffect(() => {
        if (!data) return;
        const raf = requestAnimationFrame(() => {
            const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current;
            first?.focus({ preventScroll: true });
        });
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        const onDown = (e: PointerEvent) => {
            const target = e.target as Element;
            // The open cell toggles itself on click; closing here first would reopen it.
            if (target.closest?.('[aria-expanded="true"]')) return;
            if (ref.current && !ref.current.contains(target)) onClose();
        };
        const onScroll = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerdown', onDown, true);
        globalThis.addEventListener('scroll', onScroll, true);
        globalThis.addEventListener('resize', onClose);
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            globalThis.removeEventListener('scroll', onScroll, true);
            globalThis.removeEventListener('resize', onClose);
        };
    }, [data, onClose]);

    if (!data) return null;
    const { account, day, bookings, free, reason } = data;
    const color = account.colorHex || FALLBACK_ACCOUNT_COLOR;
    const name = formatZoomAccountName(account.name);
    const when = format(day, 'EEEE, d MMM', { locale: idLocale });
    const shownFree = free.slice(0, MAX_FREE);

    return createPortal(
        <>
            {pos?.sheet && <div className="zcp-scrim" aria-hidden="true" />}
            <div ref={ref} role="dialog" aria-modal="false" aria-label={`${name}, ${when}`} tabIndex={-1}
                className={cn('zcp', pos?.above && 'is-above', pos?.sheet && 'is-sheet', !pos && 'is-measuring')}
                style={{ ...pos?.style, ['--c' as string]: color }}>
                <header className="zcp-head">
                    <i aria-hidden="true" />
                    <div>
                        <b>{name}</b>
                        <small>{when}</small>
                    </div>
                    <button type="button" className="zcp-x" onClick={onClose} aria-label="Tutup"><X aria-hidden="true" /></button>
                </header>

                {bookings.length > 0 && (
                    <section className="zcp-sec">
                        <h4>{bookings.length} meeting</h4>
                        <ul className="zcp-list">
                            {bookings.map((b) => (
                                <li key={b.id}>
                                    <button type="button" className={cn('zcp-meet', b.isMine && 'is-mine')} onClick={() => onOpenBooking(b.id)}>
                                        <span className="zcp-time">{formatClock(b.start)}–{formatClock(b.end)}</span>
                                        <span className="zcp-title">{b.title}</span>
                                        <small>{b.isMine ? 'Milik Anda' : b.bookedBy}</small>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                <section className="zcp-sec">
                    {reason ? (
                        <p className="zcp-reason">
                            {reason === 'blocked' ? <Ban aria-hidden="true" /> : reason === 'off' ? <CalendarOff aria-hidden="true" /> : <Clock aria-hidden="true" />}
                            {REASON_TEXT[reason]}
                        </p>
                    ) : (
                        <>
                            <h4>Jam kosong</h4>
                            <div className="zcp-free">
                                {shownFree.map((w, i) => (
                                    <button key={w.start} type="button" className="zcp-slot" data-autofocus={i === 0 ? '' : undefined}
                                        onClick={() => onBook(account.id, day, w.start, lengthFor(w, step))}
                                        aria-label={`Book ${name} mulai ${formatClock(w.start)}, kosong ${formatDuration(w.end - w.start)}`}>
                                        <Plus aria-hidden="true" />
                                        <span><b>{formatClock(w.start)}</b>–{formatClock(w.end)}</span>
                                    </button>
                                ))}
                            </div>
                            {free.length > MAX_FREE && <small className="zcp-more">dan {free.length - MAX_FREE} jam kosong lain di tampilan per jam</small>}
                        </>
                    )}
                </section>

                <footer className="zcp-foot">
                    <button type="button" className="zcp-link" onClick={() => onOpenDay(day)} data-autofocus={reason ? '' : undefined}>
                        Lihat jadwal per jam<ArrowRight aria-hidden="true" />
                    </button>
                </footer>
            </div>
        </>,
        document.body,
    );
}

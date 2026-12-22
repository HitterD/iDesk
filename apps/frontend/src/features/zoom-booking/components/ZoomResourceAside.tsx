import { format, parseISO, isToday, isTomorrow } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { CalendarPlus } from 'lucide-react';
import { DashPanel, DashSkeletonList, cssVars } from '@/features/dashboard/components/DashboardParts';
import type { ZoomAccount, ZoomBooking } from '../types';
import { formatZoomAccountName } from '../utils';

const DEFAULT_COLOR = '#8E8E93';
const MAX_UPCOMING = 3;

const dayLabel = (dateStr: string) => {
    const date = parseISO(dateStr.split('T')[0]);
    if (isToday(date)) return 'Hari ini';
    if (isTomorrow(date)) return 'Besok';
    return format(date, 'EEE, d MMM', { locale: idLocale });
};

/** Mockup zoom.html aside: "Upcoming Meetings" (own upcoming bookings, NEXT on the first). */
export function ZoomUpcomingPanel({ bookings, accounts, onOpen, isLoading, onBook }: {
    bookings: ZoomBooking[]; accounts: ZoomAccount[]; onOpen: (id: string) => void; isLoading?: boolean;
    /** Shown in the empty state when the viewer may book. */
    onBook?: () => void;
}) {
    const colorOf = (b: ZoomBooking) => accounts.find((a) => a.id === b.zoomAccountId)?.colorHex ?? b.zoomAccount?.colorHex ?? DEFAULT_COLOR;
    const nameOf = (b: ZoomBooking) => formatZoomAccountName(b.zoomAccount?.name ?? accounts.find((a) => a.id === b.zoomAccountId)?.name ?? 'Zoom');
    return (
        <DashPanel title="Meeting saya berikutnya">
            {isLoading ? <DashSkeletonList rows={3} /> : bookings.length === 0 ? (
                <div className="zm-upnext-empty">
                    <p>Anda belum punya meeting yang akan datang. Meeting orang lain ada di jadwal sebelah kiri.</p>
                    {onBook && <button type="button" className="zcp-link" onClick={onBook}><CalendarPlus aria-hidden="true" />Buat booking</button>}
                </div>
            ) : (
                <div className="dash-list">
                    {bookings.slice(0, MAX_UPCOMING).map((b, i) => (
                        <button key={b.id} type="button" className="dash-li" onClick={() => onOpen(b.id)}>
                            <span className="dash-pdot" style={cssVars({ '--c': colorOf(b) })} />
                            <div className="grow1">
                                <b>{b.title}</b>
                                <small>{dayLabel(b.bookingDate)} · {b.startTime.slice(0, 5).replace(':', '.')} · {nameOf(b)}</small>
                            </div>
                            {i === 0 && <span className="zm-next">NEXT</span>}
                        </button>
                    ))}
                </div>
            )}
        </DashPanel>
    );
}

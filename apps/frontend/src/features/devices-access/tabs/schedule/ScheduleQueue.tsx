import { forwardRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, CheckCircle2, Inbox } from 'lucide-react';
import type { ScheduleWeek } from '../../api';
import { ProposeFromTicket } from './ProposeFromTicket';

type QueueItem = NonNullable<ScheduleWeek['unscheduled']>[number];

interface ScheduleQueueProps {
    items: QueueItem[];
    /** The week shown: the dialog proposes the technician with the fewest installs and warns about clashes. */
    week: Pick<ScheduleWeek, 'load' | 'events'>;
}

/** "Perlu dijadwalkan": hardware that arrived and has no schedule yet, each with a button that opens the propose dialog here. */
export const ScheduleQueue = forwardRef<HTMLElement, ScheduleQueueProps>(function ScheduleQueue({ items, week }, ref) {
    const [picked, setPicked] = useState<QueueItem | null>(null);
    return (
        <section ref={ref} tabIndex={-1} className="da-card da-cpad da-queue" aria-label="Perlu dijadwalkan">
            <b className="da-cs-h"><Inbox aria-hidden="true" />Perlu dijadwalkan{items.length > 0 && <span className="da-count">{items.length}</span>}</b>
            {items.length === 0 && <p className="da-side-empty"><CheckCircle2 aria-hidden="true" />Semua barang yang siap sudah punya jadwal.</p>}
            {items.map((item) => (
                <div key={item.ticketId} className="da-qrow da-qrow--act">
                    <Link to={`/tickets/${item.ticketId}`} className="da-qrow__main">
                        <span className="da-mono">#{item.ticketNumber}</span>
                        <b>{item.title}</b>
                        <span className="da-muted">{item.requesterName || 'Pemohon'} · barang siap</span>
                    </Link>
                    <button type="button" className="req-btn da-btn-navy" onClick={() => setPicked(item)} aria-label={`Jadwalkan ${item.title}`}>
                        <CalendarPlus aria-hidden="true" />Jadwalkan
                    </button>
                </div>
            ))}
            {items.length > 0 && <p className="da-muted da-small">Jadwalkan memilih teknisi dengan beban paling ringan minggu ini. Kamu tetap bisa menggantinya.</p>}
            {picked && <ProposeFromTicket ticketId={picked.ticketId} title={picked.title} week={week} onClose={() => setPicked(null)} />}
        </section>
    );
});

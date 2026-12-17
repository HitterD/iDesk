import { forwardRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, CheckCircle2, Inbox, Loader2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ScheduleProposeModal } from '@/features/hardware-request/components/scheduling/ScheduleProposeModal';
import type { HardwareRequestItem } from '@/features/hardware-request/types';
import { useRequestFlow } from '@/features/ticket-board/components/request-flow/useRequestFlow';
import type { ScheduleWeek } from '../../api';

type QueueItem = NonNullable<ScheduleWeek['unscheduled']>[number];

interface ScheduleQueueProps {
    items: QueueItem[];
    /** The technician the calendar is filtered on: the dialog proposes them first. */
    defaultTechnicianId?: string;
}

/** "Perlu dijadwalkan": hardware that arrived and has no schedule yet, each with a button that opens the propose dialog here. */
export const ScheduleQueue = forwardRef<HTMLElement, ScheduleQueueProps>(function ScheduleQueue({ items, defaultTechnicianId }, ref) {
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
            {picked && <QueueScheduleDialog item={picked} defaultTechnicianId={defaultTechnicianId} onClose={() => setPicked(null)} />}
        </section>
    );
});

/** Loads the ticket's request (hardware id and arrived items), then opens the same propose dialog the ticket page uses. */
function QueueScheduleDialog({ item, defaultTechnicianId, onClose }: { item: QueueItem; defaultTechnicianId?: string; onClose: () => void }) {
    const client = useQueryClient();
    const { data, isLoading, isError } = useRequestFlow(item.ticketId, true);
    const close = () => {
        void client.invalidateQueries({ queryKey: ['devices-access'] });
        void client.invalidateQueries({ queryKey: ['request-flow', item.ticketId] });
        onClose();
    };
    if (isLoading) return <p className="da-muted da-qwait" aria-busy="true"><Loader2 aria-hidden="true" />Menyiapkan jadwal {item.title}…</p>;
    if (isError || !data?.hardware) {
        return <p role="alert" className="req-dialog__error">Gagal membuka permintaan ini. <Link to={`/tickets/${item.ticketId}`}>Buka tiketnya</Link></p>;
    }
    const arrived = data.hardware.items.filter((i) => i.deliveryStatus === 'ARRIVED') as unknown as HardwareRequestItem[];
    return (
        <ScheduleProposeModal open onOpenChange={(open) => { if (!open) close(); }}
            requestId={data.hardware.requestId} arrivedItems={arrived} defaultTechnicianId={defaultTechnicianId} />
    );
}

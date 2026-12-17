import { forwardRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, CheckCircle2, Inbox, Loader2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchTechnicians, type TechnicianItem } from '@/features/hardware-request/api/installation.api';
import { ScheduleProposeModal } from '@/features/hardware-request/components/scheduling/ScheduleProposeModal';
import type { HardwareRequestItem } from '@/features/hardware-request/types';
import { useRequestFlow } from '@/features/ticket-board/components/request-flow/useRequestFlow';
import type { ScheduleWeek } from '../../api';
import { lightestTechnician } from '../../rules';

const TECHS_STALE_MS = 5 * 60_000;

type QueueItem = NonNullable<ScheduleWeek['unscheduled']>[number];

interface ScheduleQueueProps {
    items: QueueItem[];
    /** Installs per technician in the week shown: the dialog proposes the one with the fewest. */
    load: ScheduleWeek['load'];
}

/** "Perlu dijadwalkan": hardware that arrived and has no schedule yet, each with a button that opens the propose dialog here. */
export const ScheduleQueue = forwardRef<HTMLElement, ScheduleQueueProps>(function ScheduleQueue({ items, load }, ref) {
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
            {picked && <QueueScheduleDialog item={picked} load={load} onClose={() => setPicked(null)} />}
        </section>
    );
});

/** Loads the ticket's request (hardware id and arrived items), then opens the same propose dialog the ticket page uses. */
function QueueScheduleDialog({ item, load, onClose }: { item: QueueItem; load: ScheduleWeek['load']; onClose: () => void }) {
    const client = useQueryClient();
    const { data, isLoading, isError } = useRequestFlow(item.ticketId, true);
    // Same query the dialog itself runs, so the list is shared and asked for once.
    const { data: technicians, isLoading: techLoading } = useQuery<TechnicianItem[]>({ queryKey: ['hardware-requests', 'technicians'], queryFn: () => fetchTechnicians(), staleTime: TECHS_STALE_MS });
    const close = () => {
        void client.invalidateQueries({ queryKey: ['devices-access'] });
        void client.invalidateQueries({ queryKey: ['request-flow', item.ticketId] });
        onClose();
    };
    if (isLoading || techLoading) return <p className="da-muted da-qwait" aria-busy="true"><Loader2 aria-hidden="true" />Menyiapkan jadwal {item.title}…</p>;
    if (isError || !data?.hardware) {
        return <p role="alert" className="req-dialog__error">Gagal membuka permintaan ini. <Link to={`/tickets/${item.ticketId}`}>Buka tiketnya</Link></p>;
    }
    const arrived = data.hardware.items.filter((i) => i.deliveryStatus === 'ARRIVED') as unknown as HardwareRequestItem[];
    return (
        <ScheduleProposeModal open onOpenChange={(open) => { if (!open) close(); }}
            requestId={data.hardware.requestId} arrivedItems={arrived} defaultTechnicianId={lightestTechnician((technicians ?? []).map((t) => t.id), load)} />
    );
}

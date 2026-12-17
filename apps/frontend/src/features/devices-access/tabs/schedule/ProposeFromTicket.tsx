import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchTechnicians, type TechnicianItem } from '@/features/hardware-request/api/installation.api';
import { ScheduleProposeModal } from '@/features/hardware-request/components/scheduling/ScheduleProposeModal';
import type { HardwareRequestItem } from '@/features/hardware-request/types';
import { TicketActionDialog } from '@/features/ticket-board/components/ticket-detail/TicketActionDialog';
import { useRequestFlow } from '@/features/ticket-board/components/request-flow/useRequestFlow';
import type { ScheduleWeek } from '../../api';
import { lightestTechnician } from '../../rules';

const TECHS_STALE_MS = 5 * 60_000;
const DIALOG_TITLE = 'Usulkan jadwal pemasangan';

interface ProposeFromTicketProps {
    ticketId: string;
    title: string;
    /** The week shown: its load picks the lightest technician, its events warn about a clash. */
    week: Pick<ScheduleWeek, 'load' | 'events'>;
    onClose: () => void;
}

/** Loading or failing, the same dialog frame shows, so the screen does not jump while the request loads. */
function DialogNote({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
    return (
        <TicketActionDialog open onClose={onClose} title={DIALOG_TITLE}>
            <div className="ticket-action-inner req-dialog">
                <div><h2>{DIALOG_TITLE}</h2></div>
                <div className="req-dialog__body">{children}</div>
                <div className="req-dialog__foot"><button type="button" className="req-btn" onClick={onClose}>Tutup</button></div>
            </div>
        </TicketActionDialog>
    );
}

/** Loads the ticket's request (hardware id and arrived items), then opens the propose dialog the ticket page uses. */
export function ProposeFromTicket({ ticketId, title, week, onClose }: ProposeFromTicketProps) {
    const client = useQueryClient();
    const { data, isLoading, isError, refetch } = useRequestFlow(ticketId, true);
    // Same query the dialog itself runs, so the list is shared and asked for once.
    const { data: technicians, isLoading: techLoading } = useQuery<TechnicianItem[]>({ queryKey: ['hardware-requests', 'technicians'], queryFn: () => fetchTechnicians(), staleTime: TECHS_STALE_MS });
    const close = () => {
        void client.invalidateQueries({ queryKey: ['devices-access'] });
        void client.invalidateQueries({ queryKey: ['request-flow', ticketId] });
        onClose();
    };
    if (isLoading || techLoading) {
        return <DialogNote onClose={onClose}><p className="req-dialog__hint da-qwait" aria-busy="true"><Loader2 aria-hidden="true" />Menyiapkan jadwal {title}…</p></DialogNote>;
    }
    if (isError || !data?.hardware) {
        return (
            <DialogNote onClose={onClose}>
                <p role="alert" className="req-dialog__error">Permintaan barang untuk {title} gagal dibuka.</p>
                <p className="req-dialog__hint"><button type="button" className="req-btn" onClick={() => void refetch()}>Coba lagi</button> atau <Link to={`/tickets/${ticketId}`}>buka tiketnya</Link>.</p>
            </DialogNote>
        );
    }
    const arrived = data.hardware.items.filter((i) => i.deliveryStatus === 'ARRIVED') as unknown as HardwareRequestItem[];
    const busy = week.events.map((e) => ({ technicianId: e.technicianId, start: e.start, end: e.end, title: e.title }));
    return (
        <ScheduleProposeModal open onOpenChange={(open) => { if (!open) close(); }} subject={title}
            requestId={data.hardware.requestId} arrivedItems={arrived} technicianLoad={week.load} busy={busy}
            defaultTechnicianId={lightestTechnician((technicians ?? []).map((t) => t.id), week.load)} />
    );
}

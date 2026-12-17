import { Link } from 'react-router-dom';
import { CalendarClock, CheckCircle2, MessageSquareQuote } from 'lucide-react';
import { TicketActionDialog } from '@/features/ticket-board/components/ticket-detail/TicketActionDialog';
import type { RescheduleItem } from '../../api';
import { whenLabel } from './scheduleFormat';

const TITLE = 'Permintaan jadwal ulang';

interface RescheduleListProps {
    items: RescheduleItem[];
    onPropose: (item: RescheduleItem) => void;
    onClose: () => void;
}

function RescheduleRow({ item, onPropose }: { item: RescheduleItem; onPropose: () => void }) {
    return (
        <li className="da-rs-row">
            <div className="da-rs-main">
                <Link to={`/tickets/${item.ticketId}`} className="da-rs-title"><span className="da-mono">#{item.ticketNumber}</span><b>{item.title}</b></Link>
                <span className="da-muted">{item.requesterName || 'Pemohon'} · teknisi {item.technicianName || 'belum dipilih'}</span>
                <span className="da-rs-old"><CalendarClock aria-hidden="true" />Waktu lama: <s>{whenLabel(item.start, item.end)}</s></span>
                {item.reason && <q className="da-rs-reason"><MessageSquareQuote aria-hidden="true" />{item.reason}</q>}
            </div>
            <button type="button" className="req-btn da-btn-navy" onClick={onPropose} aria-label={`Usulkan waktu baru untuk ${item.title}`}>Usulkan waktu baru</button>
        </li>
    );
}

/** Every install the requester asked to move, oldest ask first, each with a button that opens the propose dialog. */
export function RescheduleList({ items, onPropose, onClose }: RescheduleListProps) {
    return (
        <TicketActionDialog open onClose={onClose} title={TITLE}>
            <div className="ticket-action-inner req-dialog">
                <div>
                    <h2>{TITLE}</h2>
                    <p className="req-dialog__intro">Pemohon minta waktu lain. Usulkan waktu baru, lalu pemohon memilih lagi. Daftar ini mencakup semua minggu.</p>
                </div>
                <div className="req-dialog__body">
                    {items.length === 0
                        ? <p className="da-side-empty"><CheckCircle2 aria-hidden="true" />Tidak ada pemohon yang minta jadwal ulang.</p>
                        : <ul className="da-rs-list">{items.map((item) => <RescheduleRow key={item.scheduleId} item={item} onPropose={() => onPropose(item)} />)}</ul>}
                </div>
                <div className="req-dialog__foot"><button type="button" className="req-btn" onClick={onClose}>Tutup</button></div>
            </div>
        </TicketActionDialog>
    );
}

import { Bell, Ticket } from 'lucide-react';
import { FlowDialog } from '@/features/ticket-board/components/request-flow/dialogs/FlowDialog';
import type { AccessItem } from '../../api';
import { accessStatus, kindLabel, showDay } from './accessFormat';

interface AccessDialogProps {
    item: AccessItem;
    onClose: () => void;
    onConfirm: (item: AccessItem) => Promise<unknown>;
}

/** Who and which access the action is about, as the row showed it. */
function AccessFacts({ item }: { item: AccessItem }) {
    return (
        <dl className="ad-facts">
            <div><dt>Pemohon</dt><dd>{item.requesterName}{item.department ? ` · ${item.department}` : ''}</dd></div>
            <div><dt>Jenis akses</dt><dd>{kindLabel(item.kind)}</dd></div>
            <div><dt>Masa berlaku</dt><dd>{item.startDate ? showDay(item.startDate) : '-'} sampai {item.endDate ? showDay(item.endDate) : 'tanpa batas'} <b className={`is-${item.group}`}>{accessStatus(item)}</b></dd></div>
        </dl>
    );
}

/** "Ingatkan": shows the notice the requester gets before it goes. */
export function RemindDialog({ item, onClose, onConfirm }: AccessDialogProps) {
    const kind = kindLabel(item.kind);
    return (
        <FlowDialog open onClose={onClose} title={`Ingatkan ${item.requesterName}?`} submitLabel="Kirim pengingat" canSubmit onSubmit={() => onConfirm(item)}
            intro="Pemohon menerima notifikasi di iDesk dan bisa membuka tiket aksesnya dari situ.">
            <AccessFacts item={item} />
            <div className="ad-notice" aria-label="Isi pengingat">
                <Bell aria-hidden="true" />
                <div><b>Pengingat: akses {kind}</b>
                    <span>{item.endDate ? `Masa berlaku akses ${kind} Anda berakhir ${showDay(item.endDate)}.` : 'Mohon konfirmasi apakah akses ini masih dibutuhkan.'}</span></div>
            </div>
        </FlowDialog>
    );
}

/** "Cabut akses": files an IT Support ticket; IT takes the access away from that ticket. */
export function RevokeDialog({ item, onClose, onConfirm }: AccessDialogProps) {
    return (
        <FlowDialog open danger onClose={onClose} title="Buat tiket pencabutan akses?" submitLabel="Buat tiket" canSubmit onSubmit={() => onConfirm(item)}
            intro={`Akses ini sudah lewat masa berlakunya. Tiket IT Support dibuat atas namamu supaya aksesnya dicabut.`}>
            <AccessFacts item={item} />
            <ol className="ad-steps">
                <li><Ticket aria-hidden="true" />Tiket "Cabut akses {kindLabel(item.kind)}, {item.requesterName}" dibuat dengan prioritas sedang.</li>
                <li>Tim IT mencabut aksesnya dan menutup tiket itu.</li>
                <li>Setelah dibuat, kamu bisa langsung membuka tiketnya dari notifikasi di bawah layar.</li>
            </ol>
        </FlowDialog>
    );
}

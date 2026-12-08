import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Barcode, Image as ImageIcon, Info, Package, PackageCheck, PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TicketPill } from '@/components/ui/ticket-pill';
import { SIGNATURE_SOURCE_LABEL, type TicketSignatureSource } from '../ticket-detail/ActivityEvent';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import { getAttachmentUrl } from '../ticket-detail/utils';
import type { HardwarePhaseEvent } from './HardwareRequestCard';
import type { TicketHardwareRequest } from './hardwareFlow';

interface HandoverChatCardProps {
    event: HardwarePhaseEvent;
    actorName?: string | null;
    reason?: string | null;
    signatureSource?: TicketSignatureSource;
    createdAt: string;
    request?: TicketHardwareRequest;
    hardwareBasePath: string;
}

export const HandoverChatCard: React.FC<HandoverChatCardProps> = ({
    event,
    actorName,
    reason,
    signatureSource,
    createdAt,
    request,
    hardwareBasePath,
}) => {
    const isCompleted = request?.status === 'COMPLETED' || request?.status === 'CLOSED';
    const items = event.items ?? [];
    const recipient = event.recipientName ?? '';
    const href = `${hardwareBasePath}/${event.id}`;
    const photoSrc = event.photoUrl ? getAttachmentUrl(event.photoUrl) : '';
    const withoutRequester = Boolean(event.withoutRequester);
    const notes = event.notes ?? reason ?? '';
    const showProof = !withoutRequester || Boolean(photoSrc) || Boolean(signatureSource);

    return (
        <article className="thw-card" aria-label={`Serah terima ${event.number}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico"><PackageCheck aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>{withoutRequester ? 'Diselesaikan ICT tanpa respons pemohon' : 'Diserahkan langsung'}</b>
                    <small>
                        {event.number} · {withoutRequester ? (actorName ? toDisplayName(actorName) : 'Tim IT') : 'Stok IT'} · {formatMessageTime(createdAt)}
                    </small>
                </span>
            </header>

            <TicketPill tone={isCompleted ? 'green' : 'amber'} className="thw-card-state">
                {isCompleted ? 'Selesai' : 'Menunggu konfirmasi pemohon'}
            </TicketPill>

            {items.length > 0 && (
                <ul className="ho-items">
                    {items.map((item) => (
                        <li key={item.name}>
                            <span className="req-items__ic"><Package aria-hidden="true" /></span>
                            <div>
                                <b>{item.name} ×{item.quantity}</b>
                                {item.noAssetCode && item.codes.length === 0 && <span className="req-items__asset">Unit tanpa kode aset</span>}
                                {item.codes.length > 0 && (
                                    <span>
                                        {item.codes.map((code) => (
                                            <code key={code} className="req-items__asset">
                                                <Barcode aria-hidden="true" />{code}
                                            </code>
                                        ))}
                                    </span>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {showProof && (
                <div className="ho-proof">
                    {(!withoutRequester || photoSrc) && (
                        <figure>
                            {photoSrc ? (
                                <a href={photoSrc} target="_blank" rel="noopener noreferrer" className="ho-photo ho-photo--img">
                                    <img src={photoSrc} alt="Foto serah terima" />
                                </a>
                            ) : (
                                <div className="ho-photo"><ImageIcon aria-hidden="true" /><span>Foto serah terima</span></div>
                            )}
                            <figcaption>Foto serah terima</figcaption>
                        </figure>
                    )}
                    {(!withoutRequester || signatureSource) && (
                        <figure>
                            <div className="ho-sig"><PenLine aria-hidden="true" /><span>{signatureSource ? SIGNATURE_SOURCE_LABEL[signatureSource] : 'Ditandatangani digital'}</span></div>
                            <figcaption>TTD {actorName ? toDisplayName(actorName) : 'Tim IT'}</figcaption>
                        </figure>
                    )}
                </div>
            )}

            <p className="ho-note">
                <Info aria-hidden="true" />
                <span>
                    {withoutRequester
                        ? <>Diselesaikan ICT tanpa respons pemohon: {notes ? (notes.endsWith('.') ? notes : `${notes}.`) : 'Tanpa keterangan.'}</>
                        : <>Tanpa jadwal pemasangan (jadwal dilewati &amp; dicatat di riwayat).</>}
                    {!isCompleted && ' Tiket otomatis ditutup 1 hari kerja setelah serah terima.'}
                </span>
            </p>

            <footer className="thw-card-foot">
                <span className="thw-card-meta">
                    {recipient ? `Diterima ${recipient}` : withoutRequester ? 'Menunggu konfirmasi pemohon' : 'Serah terima stok IT'}
                </span>
                <Button asChild variant="soft">
                    <Link to={href}>Lihat detail<ArrowUpRight aria-hidden="true" /></Link>
                </Button>
            </footer>
        </article>
    );
};

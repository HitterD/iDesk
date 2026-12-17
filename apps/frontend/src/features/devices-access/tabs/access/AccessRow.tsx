import { Link } from 'react-router-dom';
import { Bell, Check, XCircle } from 'lucide-react';
import type { AccessItem } from '../../api';
import { accessStatus, isUrgent, kindLabel, showDay, type Timeline } from './accessFormat';

interface AccessRowProps {
    item: AccessItem;
    tl: Timeline;
    reminded: boolean;
    /** The revoke ticket filed from this page, when there is one. */
    revokeTicketId?: string;
    onRemind: (item: AccessItem) => void;
    onRevoke: (item: AccessItem) => void;
}

/** One access on the timeline: who, what, from when to when, how long is left, and the one thing IT does next. */
export function AccessRow({ item, tl, reminded, revokeTicketId, onRemind, onRevoke }: AccessRowProps) {
    const from = tl.pos(item.startDate, 0);
    const to = tl.pos(item.endDate, 100);
    const range = `Masa berlaku ${item.startDate ? showDay(item.startDate) : '-'} sampai ${item.endDate ? showDay(item.endDate) : 'tanpa batas'}`;
    return (
        <li className="da-tl-row" data-group={item.group}>
            <div className="da-tl-who"><b>{item.requesterName}</b><small>{item.department || '-'}</small></div>
            <div><span className="da-tag-ef">{kindLabel(item.kind)}</span></div>
            <div className="da-tl-bar" role="img" aria-label={range} title={range}>
                <span className="da-tl-today" style={{ left: `${tl.today}%` }} />
                <span className={`da-tl-fill is-${item.group}`} style={{ left: `${from}%`, width: `${Math.max(1, to - from)}%` }} />
            </div>
            <div className="da-tl-status">
                <b className={`is-${item.group}${isUrgent(item) ? ' is-urgent' : ''}`}>{accessStatus(item)}</b>
                <small>{item.endDate ? `s/d ${showDay(item.endDate)}` : 'tanpa batas'}</small>
            </div>
            <div className="da-tl-act">
                {item.group === 'expired' && (revokeTicketId
                    ? <Link className="da-done" to={`/tickets/${revokeTicketId}`}><Check aria-hidden="true" />Tiket pencabutan dibuat</Link>
                    : <button type="button" className="req-btn req-btn--danger" onClick={() => onRevoke(item)}><XCircle aria-hidden="true" />Cabut akses</button>)}
                {item.group === 'soon' && (reminded
                    ? <span className="da-done"><Check aria-hidden="true" />Sudah diingatkan</span>
                    : <button type="button" className="req-btn" onClick={() => onRemind(item)}><Bell aria-hidden="true" />Ingatkan</button>)}
                <Link className="req-btn req-btn--ghost" to={`/tickets/${item.ticketId}`} aria-label={`Buka tiket ${item.requesterName}`}>Tiket</Link>
            </div>
        </li>
    );
}

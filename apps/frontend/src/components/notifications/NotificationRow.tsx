import React from 'react';
import { Check, CheckCheck, Trash2, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { cssVars } from '@/features/dashboard/components/DashboardParts';
import { Notification } from './types/notification.types';
import { CATEGORY_UI, FALLBACK_UI } from './notificationUi';
import { CATEGORY_CONFIG, NOTIFICATION_ICONS } from './constants/notification.constants';
import { formatTimeAgo, stripEmoji } from './utils/notification.utils';
import './notification-center.css';

interface NotificationRowProps {
    notification: Notification;
    isSelectionMode: boolean;
    isSelected: boolean;
    onSelect: (id: string) => void;
    onDelete: (id: string, e: React.MouseEvent) => void;
    onMarkRead: (id: string, e: React.MouseEvent) => void;
    onViewDetails: (notification: Notification) => void;
    onAcknowledge?: (id: string) => void;
    isAcknowledgePending?: boolean;
    /** Other notifications about the same ticket or request folded into this row. */
    moreCount?: number;
}

/** "[#161226-SO-0018] Pesan baru" → chip "161226-SO-0018" + title "Pesan baru". */
const TICKET_PREFIX = /^\s*\[#([^\]]+)\]\s*/;
export const splitTicketTitle = (raw: string): { ticket: string | null; title: string } => {
    const title = stripEmoji(raw);
    const m = TICKET_PREFIX.exec(title);
    return m ? { ticket: m[1], title: title.slice(m[0].length) } : { ticket: null, title };
};

/**
 * One compact line per notification (design v3): category icon, ticket chip + title + unread dot,
 * a one-line preview, and the time on the right that turns into the actions on hover or focus.
 * The text block is one button (open or select); every other control is its sibling, never nested.
 */
export const NotificationRow: React.FC<NotificationRowProps> = ({
    notification, isSelectionMode, isSelected, onSelect, onDelete, onMarkRead, onViewDetails, onAcknowledge, isAcknowledgePending, moreCount = 0,
}) => {
    const needsAck = Boolean(notification.requiresAcknowledge && !notification.acknowledgedAt);
    const Icon = needsAck ? TriangleAlert : (NOTIFICATION_ICONS[notification.type] || NOTIFICATION_ICONS.SYSTEM);
    const ui = CATEGORY_UI[notification.category] ?? FALLBACK_UI;
    const categoryLabel = CATEGORY_CONFIG[notification.category]?.label ?? 'Sistem';
    const { ticket, title } = splitTicketTitle(notification.title);
    const time = formatTimeAgo(notification.createdAt);

    return (
        <div className={cn('nc-row mg-notif', !notification.isRead && 'is-unread', isSelected && 'is-selected', moreCount > 0 && 'is-stacked', needsAck && 'is-crit')}>
            {isSelectionMode && (
                <input type="checkbox" className="mg-check" checked={isSelected} onChange={() => onSelect(notification.id)} aria-label={`Pilih notifikasi: ${title}`} />
            )}
            <span className="nc-ico" style={cssVars({ '--c': needsAck ? 'var(--dash-red)' : ui.hue })} role="img" aria-label={needsAck ? 'Kritis' : categoryLabel}>
                <Icon aria-hidden="true" />
            </span>
            <button type="button" className="nc-main" aria-pressed={isSelectionMode ? isSelected : undefined}
                onClick={() => (isSelectionMode ? onSelect(notification.id) : onViewDetails(notification))}>
                <span className="nc-l1">
                    {ticket && <span className="nc-tno">{ticket}</span>}
                    <b>{title}</b>
                    {!notification.isRead && <i className="nc-dot" aria-label="Belum dibaca" />}
                    {moreCount > 0 && <span className="mg-notif-more">+{moreCount} sebelumnya</span>}
                </span>
                <small className="nc-l2">{notification.message}</small>
            </button>
            {needsAck && onAcknowledge && (
                <button type="button" className="idesk-btn is-danger is-solid nc-ack" onClick={() => onAcknowledge(notification.id)} disabled={isAcknowledgePending} aria-busy={isAcknowledgePending || undefined}>
                    <CheckCheck aria-hidden="true" />Acknowledge
                </button>
            )}
            <span className="nc-tm">
                <time className="nc-time" dateTime={notification.createdAt}>{time}</time>
                <span className="nc-acts">
                    {!isSelectionMode && (
                        <button type="button" className="idesk-btn is-ghost nc-go" onClick={() => onViewDetails(notification)}>{ui.action}</button>
                    )}
                    {!notification.isRead && (
                        <button type="button" className="res-icon-btn" onClick={(e) => onMarkRead(notification.id, e)} title="Tandai dibaca" aria-label="Tandai dibaca">
                            <Check aria-hidden="true" />
                        </button>
                    )}
                    <button type="button" className="res-icon-btn is-danger" onClick={(e) => onDelete(notification.id, e)} title="Hapus notifikasi" aria-label="Hapus notifikasi">
                        <Trash2 aria-hidden="true" />
                    </button>
                </span>
            </span>
        </div>
    );
};

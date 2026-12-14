import React, { useState } from 'react';
import { Download, MessageSquareShare, MoreVertical, Reply, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { dateSeparatorLabel, formatMessageTime, toDisplayName } from '../messageThread';
import { MAX_ZOOM, MIN_ZOOM } from '../useZoomPan';
import type { MediaItem } from './ticketMedia';

export interface MediaViewerActions {
    onJump?: () => void;
    onReply?: () => void;
    onClose: () => void;
}

interface ZoomControls {
    percent: number;
    scale: number;
    zoomIn: () => void;
    zoomOut: () => void;
    fit: () => void;
    rotate: () => void;
}

interface MediaViewerHeaderProps extends MediaViewerActions {
    item: MediaItem;
    position: number;
    total: number;
    /** Present only for pictures: videos have no zoom or rotation. */
    zoom?: ZoomControls;
}

const stamp = (createdAt?: string) => (createdAt ? `${dateSeparatorLabel(createdAt)} ${formatMessageTime(createdAt)}` : '');

/** Sender, time and "N dari M" on the left; jump, reply, zoom, rotate, download and close on the right. */
export const MediaViewerHeader: React.FC<MediaViewerHeaderProps> = ({ item, position, total, zoom, onJump, onReply, onClose }) => {
    const [menuOpen, setMenuOpen] = useState(false);
    const name = toDisplayName(item.sender?.fullName) || item.name;
    const time = stamp(item.createdAt);
    const hasMessageActions = Boolean(onJump || onReply);

    return (
        <header className="mv-bar">
            <div className="mv-sender">
                {item.sender && <UserAvatar user={item.sender} size="sm" className="mv-av" />}
                <div className="min-w-0">
                    <div className="mv-name" title={name}>{name}</div>
                    <div className="mv-time">
                        {time && <>{time} · </>}
                        <b aria-live="polite">{position} dari {total}</b>
                    </div>
                </div>
            </div>

            <div className="mv-acts">
                {onJump && (
                    <button type="button" className="mv-ib mv-desk" onClick={onJump} aria-label="Lompat ke pesan" title="Lompat ke pesan">
                        <MessageSquareShare aria-hidden="true" />
                    </button>
                )}
                {onReply && (
                    <button type="button" className="mv-ib mv-desk" onClick={onReply} aria-label="Balas" title="Balas">
                        <Reply aria-hidden="true" />
                    </button>
                )}
                {hasMessageActions && <span className="mv-sep mv-desk" aria-hidden="true" />}
                {zoom && (
                    <>
                        <span className="mv-zgrp mv-desk">
                            <button type="button" className="mv-ib" onClick={zoom.zoomOut} disabled={zoom.scale <= MIN_ZOOM} aria-label="Perkecil" title="Perkecil (-)">
                                <ZoomOut aria-hidden="true" />
                            </button>
                            <button type="button" className="mv-pct" onClick={zoom.fit} aria-label={`Zoom ${zoom.percent}%, klik untuk menyesuaikan ke layar`} title="Sesuaikan ke layar (0)">
                                {zoom.percent}%
                            </button>
                            <button type="button" className="mv-ib" onClick={zoom.zoomIn} disabled={zoom.scale >= MAX_ZOOM} aria-label="Perbesar" title="Perbesar (+)">
                                <ZoomIn aria-hidden="true" />
                            </button>
                        </span>
                        <button type="button" className="mv-ib" onClick={zoom.rotate} aria-label="Putar gambar" title="Putar (R)">
                            <RotateCw aria-hidden="true" />
                        </button>
                    </>
                )}
                <a href={item.url} download={item.name} target="_blank" rel="noopener noreferrer" className="mv-ib" aria-label={`Unduh ${item.name}`} title="Unduh">
                    <Download aria-hidden="true" />
                </a>
                {hasMessageActions && (
                    <span className="mv-more mv-mobile">
                        <button type="button" className="mv-ib" onClick={() => setMenuOpen((o) => !o)} aria-label="Lainnya" aria-expanded={menuOpen} aria-haspopup="menu">
                            <MoreVertical aria-hidden="true" />
                        </button>
                        {menuOpen && (
                            <span className="mv-menu" role="menu">
                                {onJump && <button type="button" role="menuitem" onClick={onJump}><MessageSquareShare aria-hidden="true" />Lompat ke pesan</button>}
                                {onReply && <button type="button" role="menuitem" onClick={onReply}><Reply aria-hidden="true" />Balas</button>}
                            </span>
                        )}
                    </span>
                )}
                <span className="mv-sep mv-desk" aria-hidden="true" />
                <button type="button" className="mv-ib" onClick={onClose} aria-label="Tutup pratinjau" title="Tutup (Esc)">
                    <X aria-hidden="true" />
                </button>
            </div>
        </header>
    );
};

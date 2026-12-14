import React, { useState } from 'react';
import { ImageOff, Play, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MediaThumb, cachedDuration } from './MediaThumb';
import { albumLayout, formatDuration, type MediaKind } from './ticketMedia';
import './media-album.css';

export interface AlbumMedia {
    url: string;
    kind: MediaKind;
    name: string;
}

type Orientation = 'landscape' | 'portrait';

const AlbumTile: React.FC<{
    media: AlbumMedia;
    hidden: number;
    orientation?: Orientation;
    onOpen: () => void;
    onSize?: (width: number, height: number) => void;
}> = ({ media, hidden, orientation, onOpen, onSize }) => {
    const [failed, setFailed] = useState(false);
    const [duration, setDuration] = useState(() => cachedDuration(media.url));
    const isVideo = media.kind === 'video';
    const label = hidden > 0
        ? `Buka ${media.name} dan ${hidden} media lainnya`
        : `Buka ${isVideo ? 'video' : 'gambar'} ${media.name}`;

    return (
        <button type="button" className={cn('chat-album-tile', orientation && `is-${orientation}`)} onClick={onOpen} aria-label={label} title={media.name}>
            {failed ? (
                <span className="chat-album-broken">
                    {isVideo ? <Video aria-hidden="true" /> : <ImageOff aria-hidden="true" />}
                    <span>{media.name}</span>
                </span>
            ) : (
                <MediaThumb
                    url={media.url}
                    kind={media.kind}
                    alt={media.name}
                    className="chat-album-media"
                    onSize={onSize}
                    onDuration={setDuration}
                    onError={() => setFailed(true)}
                />
            )}
            {isVideo && !failed && (
                <>
                    <span className="chat-album-play" aria-hidden="true"><Play /></span>
                    <span className="chat-album-scrim" aria-hidden="true" />
                    <span className="chat-album-dur"><Video aria-hidden="true" />{formatDuration(duration)}</span>
                </>
            )}
            {hidden > 0 && <span className="chat-album-more" aria-hidden="true">+{hidden}</span>}
        </button>
    );
};

interface MediaAlbumGridProps {
    media: AlbumMedia[];
    onOpen: (url: string) => void;
    /** Time (and ticks) laid over the bottom corner, for a bubble with nothing under the album. */
    overlay?: React.ReactNode;
}

/**
 * WhatsApp-style album: 1 tile full width (portrait or landscape from the real size), 2 side by side,
 * 3 as one tall + two small, 4 as 2x2; more than 4 puts "+N" over the fourth.
 */
export const MediaAlbumGrid: React.FC<MediaAlbumGridProps> = ({ media, onOpen, overlay }) => {
    const [orientation, setOrientation] = useState<Orientation>('landscape');
    if (media.length === 0) return null;
    const layout = albumLayout(media.length);
    const shown = media.slice(0, layout.tiles);

    return (
        <div className="chat-album">
            <div className={cn('chat-album-grid', `g-${layout.variant}`)} data-testid="chat-album" data-variant={layout.variant}>
                {shown.map((item, i) => (
                    <AlbumTile
                        key={`${i}-${item.url}`}
                        media={item}
                        hidden={i === layout.tiles - 1 ? layout.hidden : 0}
                        orientation={layout.variant === 1 ? orientation : undefined}
                        onOpen={() => onOpen(item.url)}
                        onSize={layout.variant === 1 ? (w, h) => setOrientation(h > w ? 'portrait' : 'landscape') : undefined}
                    />
                ))}
            </div>
            {overlay && <span className="chat-album-overlay">{overlay}</span>}
        </div>
    );
};

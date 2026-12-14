import React, { useEffect, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MediaThumb, cachedDuration } from './MediaThumb';
import { formatDuration, type MediaItem } from './ticketMedia';

const StripThumb: React.FC<{ item: MediaItem; index: number; total: number; active: boolean; onSelect: () => void }> = ({ item, index, total, active, onSelect }) => {
    const [duration, setDuration] = useState(() => cachedDuration(item.url));
    return (
        <button
            type="button"
            className={cn('mv-st', active && 'is-on')}
            onClick={onSelect}
            aria-label={`Media ${index + 1} dari ${total}: ${item.name}`}
            aria-current={active ? 'true' : undefined}
            data-active={active || undefined}
        >
            <MediaThumb url={item.url} kind={item.kind} alt="" className="mv-st-media" onDuration={setDuration} />
            {item.kind === 'video' && (
                <span className="mv-st-dur"><Video aria-hidden="true" />{formatDuration(duration)}</span>
            )}
        </button>
    );
};

interface MediaFilmstripProps {
    items: MediaItem[];
    index: number;
    onSelect: (index: number) => void;
}

/** Thumbnails of every item, a thin divider between messages; the active one stays scrolled into view. */
export const MediaFilmstrip: React.FC<MediaFilmstripProps> = ({ items, index, onSelect }) => {
    const stripRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const strip = stripRef.current;
        const active = strip?.querySelector<HTMLElement>('[data-active]');
        if (!strip || !active) return;
        strip.scrollTo?.({ left: active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2, behavior: 'smooth' });
    }, [index]);

    if (items.length < 2) return null;

    return (
        <nav ref={stripRef} className="mv-strip" aria-label="Media tiket">
            {items.map((item, i) => (
                <React.Fragment key={`${i}-${item.url}`}>
                    {i > 0 && item.messageId !== items[i - 1].messageId && <span className="mv-st-gap" aria-hidden="true" />}
                    <StripThumb item={item} index={i} total={items.length} active={i === index} onSelect={() => onSelect(i)} />
                </React.Fragment>
            ))}
        </nav>
    );
};

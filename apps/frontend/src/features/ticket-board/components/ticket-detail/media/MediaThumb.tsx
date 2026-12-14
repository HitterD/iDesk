import React, { useEffect, useRef, useState } from 'react';
import type { MediaKind } from './ticketMedia';

/** Lengths read so far, so the album, the strip and the player do not each wait for metadata again. */
const durationCache = new Map<string, number>();
export const cachedDuration = (url: string): number | undefined => durationCache.get(url);
export const rememberDuration = (url: string, seconds: number) => {
    if (Number.isFinite(seconds) && seconds > 0) durationCache.set(url, seconds);
};

/** Seek a hair past zero so browsers paint the first frame instead of a black box. */
const POSTER_FRAGMENT = '#t=0.1';
/** Start loading a little before the tile scrolls into view. */
const LAZY_MARGIN = '200px';

/** True once the element is near the viewport; true at once where IntersectionObserver is missing. */
function useNearViewport<T extends Element>(ref: React.RefObject<T | null>): boolean {
    const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
    useEffect(() => {
        if (near || !ref.current) return undefined;
        const observer = new IntersectionObserver(([entry]) => {
            if (entry?.isIntersecting) {
                setNear(true);
                observer.disconnect();
            }
        }, { rootMargin: LAZY_MARGIN });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [near, ref]);
    return near;
}

interface MediaThumbProps {
    url: string;
    kind: MediaKind;
    alt: string;
    className?: string;
    /** Natural size once known, for portrait/landscape tiles. */
    onSize?: (width: number, height: number) => void;
    onDuration?: (seconds: number) => void;
    onError?: () => void;
}

/**
 * A cover-cropped still: images load lazily, videos mount only near the viewport and fetch
 * metadata alone (first frame + length), never the whole file.
 */
export const MediaThumb: React.FC<MediaThumbProps> = ({ url, kind, alt, className, onSize, onDuration, onError }) => {
    const holderRef = useRef<HTMLSpanElement>(null);
    const near = useNearViewport(holderRef);

    if (kind === 'image') {
        return (
            <img
                src={url}
                alt={alt}
                loading="lazy"
                decoding="async"
                draggable={false}
                className={className}
                onLoad={(e) => onSize?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
                onError={onError}
            />
        );
    }

    return (
        <span ref={holderRef} className={className} data-kind="video">
            {near && (
                <video
                    src={`${url}${POSTER_FRAGMENT}`}
                    preload="metadata"
                    muted
                    playsInline
                    disablePictureInPicture
                    tabIndex={-1}
                    aria-hidden="true"
                    onLoadedMetadata={(e) => {
                        const video = e.currentTarget;
                        rememberDuration(url, video.duration);
                        onDuration?.(video.duration);
                        onSize?.(video.videoWidth, video.videoHeight);
                    }}
                    onError={onError}
                />
            )}
        </span>
    );
};

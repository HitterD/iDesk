import { useCallback, useMemo, useState } from 'react';
import { collectTicketMedia, mediaKindOf, mediaNameOf, type MediaItem, type MediaSourceMessage } from './ticketMedia';

export interface TicketMediaViewerState {
    /** What the viewer pages through; empty while closed. */
    items: MediaItem[];
    /** Position of the open item in `items`; -1 while closed. */
    index: number;
    isOpen: boolean;
    /** Opens on a resolved URL, as the bubbles and cards report it. */
    open: (url: string) => void;
    goTo: (index: number) => void;
    close: () => void;
}

/** A URL the thread does not hold (e.g. a ticket info card): viewed on its own. */
const standalone = (url: string): MediaItem => ({
    url,
    kind: mediaKindOf(url) ?? 'image',
    name: mediaNameOf(url),
    canReply: false,
});

/**
 * Viewer state for one ticket: every picture and video in the thread, oldest first. The open item is
 * kept by URL, not position, so messages arriving or being deleted while it is open do not shift it.
 */
export function useTicketMediaViewer(messages: MediaSourceMessage[] | null | undefined, canSeeInternal: boolean): TicketMediaViewerState {
    const [openUrl, setOpenUrl] = useState<string | null>(null);
    const all = useMemo(() => collectTicketMedia(messages, canSeeInternal), [messages, canSeeInternal]);

    const items = useMemo(() => {
        if (!openUrl) return [];
        return all.some((item) => item.url === openUrl) ? all : [standalone(openUrl)];
    }, [all, openUrl]);
    const index = openUrl ? items.findIndex((item) => item.url === openUrl) : -1;

    const goTo = useCallback((next: number) => {
        const target = items[next];
        if (target) setOpenUrl(target.url);
    }, [items]);

    return {
        items,
        index,
        isOpen: index >= 0,
        open: setOpenUrl,
        goTo,
        close: useCallback(() => setOpenUrl(null), []),
    };
}

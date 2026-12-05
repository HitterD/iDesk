import { useCallback, useEffect, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';

const NARROW_INSPECTOR_QUERY = '(max-width: 1439.98px)';
const SHORT_VIEWPORT_QUERY = '(max-height: 799.98px)';

const drawerStorageKey = (userId?: string) => `idesk:inspector-drawer:${userId || 'anon'}`;

function readDrawerPref(userId?: string): boolean {
    if (typeof window === 'undefined') return false;
    try {
        return window.localStorage.getItem(drawerStorageKey(userId)) === 'open';
    } catch {
        return false;
    }
}

function writeDrawerPref(userId: string | undefined, open: boolean): void {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(drawerStorageKey(userId), open ? 'open' : 'closed');
    } catch {
        // Ignore storage quota or private-mode restrictions.
    }
}

/** True below 1440 px: right inspector collapses to a 56 px icon strip and chat cards compact. */
export function useIsNarrowInspector(): boolean {
    return useMediaQuery(NARROW_INSPECTOR_QUERY);
}

/** True below 800 px viewport height: the slim status bar scrolls inside `.chat-stream`. */
export function useIsShortViewport(): boolean {
    return useMediaQuery(SHORT_VIEWPORT_QUERY);
}

/** Per-user persisted open/closed state for the narrow (< 1440 px) inspector overlay drawer. */
export function useInspectorDrawerState(userId?: string) {
    const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(() => readDrawerPref(userId));

    useEffect(() => {
        setIsDrawerOpen(readDrawerPref(userId));
    }, [userId]);

    const setDrawerOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
        setIsDrawerOpen((prev) => {
            const resolved = typeof next === 'function' ? next(prev) : next;
            writeDrawerPref(userId, resolved);
            return resolved;
        });
    }, [userId]);

    const toggleDrawer = useCallback(() => {
        setDrawerOpen((prev) => !prev);
    }, [setDrawerOpen]);

    return { isDrawerOpen, setDrawerOpen, toggleDrawer };
}

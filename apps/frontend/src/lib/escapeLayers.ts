import { useEffect, useRef } from 'react';

/** Anything that owns Escape before a page-level or lower layer may react to it. */
export const ESCAPE_OVERLAY_SELECTOR =
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-mention-picker]';

/** True when a dialog, menu, listbox or mention picker is open, optionally ignoring `except` (the caller's own layer). */
export function hasOpenOverlay(except?: Element | null): boolean {
    if (typeof document === 'undefined') return false;
    return Array.from(document.querySelectorAll(ESCAPE_OVERLAY_SELECTOR)).some(
        el => el !== except && !(except && except.contains(el)),
    );
}

/** An Escape that a higher layer already used must not be used again. */
export function canHandleEscape(e: KeyboardEvent, except?: Element | null): boolean {
    return e.key === 'Escape' && !e.defaultPrevented && !hasOpenOverlay(except);
}

/**
 * Closes one non-modal layer (drawer, popover) on Escape. Listens in the capture phase so it runs before
 * page-level handlers, and consumes the key so exactly one layer closes per press.
 */
export function useEscapeLayer(open: boolean, onClose: () => void, layerRef?: React.RefObject<Element | null>) {
    const closeRef = useRef(onClose);
    useEffect(() => {
        closeRef.current = onClose;
    });
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (!canHandleEscape(e, layerRef?.current)) return;
            e.preventDefault();
            e.stopPropagation();
            closeRef.current();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [open, layerRef]);
}

import React, { useRef, useState } from 'react';

/** Touch: drag a bubble right this far to reply (WhatsApp); it follows the finger up to the cap. */
export const SWIPE_REPLY_PX = 56;
const SWIPE_MAX_PX = 76;
/** A drag that moves more up/down than sideways is a scroll, not a swipe. */
const SWIPE_START_PX = 8;
const HAPTIC_MS = 10;

/**
 * Swipe right on a bubble to quote it in the composer. Returns the current drag offset (for the
 * bubble's transform and the reply hint) and the pointer handlers to spread on the bubble.
 */
export function useSwipeReply(onReply: () => void, enabled: boolean) {
    const start = useRef<{ x: number; y: number; swiping: boolean } | null>(null);
    const [offset, setOffset] = useState(0);

    const reset = () => {
        start.current = null;
        setOffset(0);
    };

    const handlers = {
        onPointerDown: (event: React.PointerEvent) => {
            if (!enabled || event.pointerType !== 'touch') return;
            start.current = { x: event.clientX, y: event.clientY, swiping: false };
        },
        onPointerMove: (event: React.PointerEvent) => {
            const origin = start.current;
            if (!origin) return;
            const dx = event.clientX - origin.x;
            const dy = Math.abs(event.clientY - origin.y);
            if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
            if (!origin.swiping) {
                if (dy > SWIPE_START_PX && dy > dx) { reset(); return; }
                if (dx < SWIPE_START_PX) return;
                origin.swiping = true;
            }
            setOffset(Math.max(0, Math.min(SWIPE_MAX_PX, dx)));
        },
        onPointerUp: () => {
            if (offset >= SWIPE_REPLY_PX) {
                try { navigator.vibrate?.(HAPTIC_MS); } catch { /* vibration is optional */ }
                onReply();
            }
            reset();
        },
        onPointerCancel: reset,
    };

    return { offset, handlers };
}

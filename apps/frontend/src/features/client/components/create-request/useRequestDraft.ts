import { useCallback, useEffect, useRef, useState } from 'react';

const SAVE_DELAY_MS = 500;

export const draftKey = (userId: string, kind: 'hardware' | 'eform' | `eform-renew-${string}` | `eform-for-${string}`): string => `idesk:req-draft:${userId}:${kind}`;

/** True when a saved draft exists for this key (storage errors count as none). */
export function hasRequestDraft(key: string): boolean {
    try { return localStorage.getItem(key) !== null; } catch { return false; }
}

/** Forgets a saved draft of a kind that may not be filed under this key, so the form starts clean. */
export function dropDraftOfKind(key: string, kind: string): void {
    try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as { kind?: unknown } | null;
        if (saved?.kind === kind) localStorage.removeItem(key);
    } catch { /* blocked or broken storage: `read` already falls back to the initial values */ }
}

function read<T>(key: string, initial: T, sanitize?: (saved: Record<string, unknown>, initial: T) => T): T {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return initial;
        const saved = JSON.parse(raw) as T;
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
            return sanitize ? sanitize(saved as Record<string, unknown>, initial) : { ...initial, ...saved };
        }
        return saved;
    } catch {
        return initial;
    }
}

/**
 * A form's values kept in the browser so a reload or an accidental close does not lose them. Saves 500 ms after the
 * last change; storage that is blocked or holds garbage never breaks the form (it just forgets).
 * Returns [value, set, clear].
 */
export function useRequestDraft<T>(
    key: string,
    initial: T,
    sanitize?: (saved: Record<string, unknown>, initial: T) => T,
): [T, (next: T) => void, () => void] {
    const [value, setValue] = useState<T>(() => read(key, initial, sanitize));
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const initialRef = useRef(initial);

    const set = useCallback((next: T) => {
        setValue(next);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* blocked storage: the draft is simply not kept */ }
        }, SAVE_DELAY_MS);
    }, [key]);

    const clear = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        try { localStorage.removeItem(key); } catch { /* nothing to remove */ }
        setValue(initialRef.current);
    }, [key]);

    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    return [value, set, clear];
}

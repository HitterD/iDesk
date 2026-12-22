/**
 * Zoom ends a meeting when the next booking on the same account starts, so a meeting
 * booked right before someone else's cannot run over. Among the accounts free for the
 * requested time, prefer one with room after the end time.
 */

/** Room after the end time that counts as "not right after". */
export const ROOM_AFTER_END_MINUTES = 30;

export interface FreeAccountCandidate<T> {
    account: T;
    /** Start of this account's next booking that day at or after the end time, minutes after midnight; null when none. */
    nextStart: number | null;
}

export function toMinutes(hhmm: string): number {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
}

/**
 * The first candidate (in the order given) with at least ROOM_AFTER_END_MINUTES free after
 * the end; when none has that much, the one with the most room. Null for no candidates.
 */
export function pickAccountWithRoom<T>(candidates: FreeAccountCandidate<T>[], endMinute: number): T | null {
    if (candidates.length === 0) return null;
    const room = (c: FreeAccountCandidate<T>) => (c.nextStart === null ? Number.POSITIVE_INFINITY : c.nextStart - endMinute);
    const roomy = candidates.find((c) => room(c) >= ROOM_AFTER_END_MINUTES);
    if (roomy) return roomy.account;
    return candidates.reduce((best, c) => (room(c) > room(best) ? c : best)).account;
}

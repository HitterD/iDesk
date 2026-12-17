/**
 * True for mail-server answers that say the address itself is wrong (550/551/553, or an
 * extended 5.1.x code). Login, relay and mailbox-full errors stay retryable, because an
 * admin can fix those and the mail should still go out afterwards.
 */
export function isPermanentMailError(error?: string | null): boolean {
    if (!error) return false;
    return /\b(550|551|553)\b/.test(error) || /\b5\.1\.\d{1,2}\b/.test(error);
}

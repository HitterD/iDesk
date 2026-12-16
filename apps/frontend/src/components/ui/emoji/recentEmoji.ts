/** The emoji this browser picked last, newest first, so the picker opens on them. */
const STORAGE_KEY = 'idesk.chat.recentEmoji';
const MAX_RECENT = 24;
export const DEFAULT_RECENT_EMOJI = ['👍', '🙏', '🙂', '😂', '❤️', '✅', '🎉', '👀', '🔥', '🤝', '😅', '💯'];

export function readRecentEmoji(): string[] {
    try {
        const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
        if (Array.isArray(stored) && stored.every((item) => typeof item === 'string') && stored.length > 0) {
            return stored.slice(0, MAX_RECENT);
        }
    } catch (error) {
        // Storage blocked (private mode) or a broken value: the defaults still give a useful first page.
        console.warn('Emoji terakhir tidak bisa dibaca', error);
    }
    return DEFAULT_RECENT_EMOJI;
}

export function rememberEmoji(emoji: string): string[] {
    const next = [emoji, ...readRecentEmoji().filter((item) => item !== emoji)].slice(0, MAX_RECENT);
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
        console.warn('Emoji terakhir tidak bisa disimpan', error);
    }
    return next;
}

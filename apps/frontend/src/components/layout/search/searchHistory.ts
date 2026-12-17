import type { MenuEntry } from './searchMenuStore';

/** A ticket the user opened lately, shown before they type anything. */
export interface RecentTicket {
    id: string;
    ticketNumber?: string | null;
    title: string;
    status?: string;
}

export const RECENT_TICKET_LIMIT = 5;
const recentKey = (userId: string) => `idesk.search.recent.${userId}`;
const menuUseKey = (userId: string) => `idesk.search.menuUse.${userId}`;

function read<T>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
        return fallback;
    }
}

function write(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Storage full or blocked: the history is a convenience, never an error.
    }
}

export function readRecentTickets(userId?: string): RecentTicket[] {
    if (!userId) return [];
    const list = read<RecentTicket[]>(recentKey(userId), []);
    return Array.isArray(list) ? list.filter((t) => t && typeof t.id === 'string' && typeof t.title === 'string') : [];
}

/** Newest first, one entry per ticket. */
export function rememberRecentTicket(userId: string | undefined, ticket: RecentTicket): void {
    if (!userId || !ticket.id) return;
    const rest = readRecentTickets(userId).filter((t) => t.id !== ticket.id);
    const entry: RecentTicket = { id: ticket.id, ticketNumber: ticket.ticketNumber ?? null, title: ticket.title, status: ticket.status };
    write(recentKey(userId), [entry, ...rest].slice(0, RECENT_TICKET_LIMIT));
}

export function recordMenuUse(userId: string | undefined, key: string): void {
    if (!userId) return;
    const counts = read<Record<string, number>>(menuUseKey(userId), {});
    write(menuUseKey(userId), { ...counts, [key]: (counts[key] ?? 0) + 1 });
}

/** The pages this user opens most from the search; the first sidebar pages until there is a history. */
export function frequentMenus(userId: string | undefined, items: MenuEntry[], limit: number): MenuEntry[] {
    const counts = userId ? read<Record<string, number>>(menuUseKey(userId), {}) : {};
    return items
        .map((item, position) => ({ item, position, uses: counts[item.key] ?? 0 }))
        .sort((a, b) => b.uses - a.uses || a.position - b.position)
        .slice(0, limit)
        .map(({ item }) => item);
}

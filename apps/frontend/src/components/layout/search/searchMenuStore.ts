import { useEffect } from 'react';
import { create } from 'zustand';
import { ticketSearchTokens } from '@/lib/ticketSearch';

/** A page from the sidebar, as the header search offers it under "Menu". */
export interface MenuEntry {
    key: string;
    label: string;
    path: string;
    /** Sidebar group, e.g. "Request Center". */
    group?: string;
}

interface SearchMenuState {
    items: MenuEntry[];
    setItems: (items: MenuEntry[]) => void;
}

/** The sidebar publishes what this user may open; the header search reads it, so both always agree. */
export const useSearchMenuStore = create<SearchMenuState>((set) => ({
    items: [],
    setItems: (items) => set({ items }),
}));

/** Sidebar side: publish the visible pages whenever they change. */
export function usePublishSearchMenu(items: MenuEntry[]): void {
    const setItems = useSearchMenuStore((state) => state.setItems);
    const signature = items.map((item) => `${item.key}|${item.path}|${item.label}|${item.group ?? ''}`).join('\n');
    useEffect(() => {
        setItems(items);
        // `signature` stands for `items`: a new array with the same pages must not republish.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signature, setItems]);
}

/** Every word must appear in the page name or its group ("req cen" finds Request Center pages). */
export function matchMenu(items: MenuEntry[], query: string, limit: number): MenuEntry[] {
    const tokens = ticketSearchTokens(query);
    if (!tokens.length) return [];
    return items
        .filter((item) => {
            const text = `${item.label} ${item.group ?? ''}`.toLowerCase();
            return tokens.every((token) => text.includes(token));
        })
        .slice(0, limit);
}

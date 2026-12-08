import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSocket } from '@/lib/socket';
import api from '@/lib/api';
import { notePath, type TicketNoteSummary } from './types';

export function useTicketNotes(ticketId: string, userId: string, enabled = true, search = '') {
    const client = useQueryClient();
    const { socket } = useSocket();
    const trimmed = search.trim();
    const [debounced, setDebounced] = useState(trimmed);
    useEffect(() => {
        if (!trimmed) return;
        const timer = setTimeout(() => setDebounced(trimmed), 200);
        return () => clearTimeout(timer);
    }, [trimmed]);
    const activeSearch = trimmed ? debounced : '';
    useEffect(() => {
        const changed = (payload?: { ticketId?: string }) => {
            if (payload?.ticketId && payload.ticketId !== ticketId) return;
            void client.invalidateQueries({ queryKey: ['private-ticket-notes', userId, ticketId] });
            void client.invalidateQueries({ queryKey: ['private-ticket-note', userId, ticketId] });
            void client.invalidateQueries({ queryKey: ['private-note-discussion', userId] });
        };
        socket?.on('ticket-note:changed', changed);
        return () => { socket?.off('ticket-note:changed', changed); };
    }, [socket, client, userId, ticketId]);
    const key = ['private-ticket-notes', userId, ticketId, activeSearch];
    const query = useQuery({
        queryKey: key,
        enabled,
        placeholderData: previous => previous,
        queryFn: async () => (await (activeSearch
            ? api.get<TicketNoteSummary[]>(notePath(ticketId), { params: { search: activeSearch } })
            : api.get<TicketNoteSummary[]>(notePath(ticketId)))).data,
        refetchInterval: enabled ? 10_000 : false,
        retry: false,
        gcTime: 0,
    });
    const refresh = () => client.invalidateQueries({ queryKey: ['private-ticket-notes', userId, ticketId] });
    const staleSearch = query.isPlaceholderData || activeSearch !== trimmed;
    const notes = query.error ? [] : (query.data ?? []).map(note => staleSearch && note.matchedSearch ? { ...note, matchedSearch: false } : note);
    return { notes, loading: query.isLoading, error: query.error, refresh };
}

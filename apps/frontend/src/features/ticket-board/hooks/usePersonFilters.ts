import { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import { useAuth } from '@/stores/useAuth';
import type { Agent } from '../components/AgentSelectList';
import { MAX_PERSON_FILTER_SELECTIONS, UNASSIGNED_ID, type PersonOption } from '../components/person-filter/PersonFilterPopover';

export type DevQueueScope = 'oracle' | 'web-dev' | 'mobile-dev';

interface RequesterRow {
    id: string;
    fullName: string;
    email?: string;
    avatarUrl?: string | null;
    department?: { name?: string } | null;
    site?: { code?: string } | null;
}

export interface PersonFilterKind {
    selected: string[];
    onChange: (ids: string[]) => void;
    options: PersonOption[];
    /** Name lookup for chips, including people no longer in the visible option list. */
    nameOf: (id: string) => string;
}

export interface PersonFilterModel {
    me: PersonOption | null;
    requester: PersonFilterKind & { onSearch: (query: string) => void; isLoading: boolean };
    pic: PersonFilterKind;
}

const REQUESTER_LIMIT = 20;
const toOption = (row: RequesterRow): PersonOption => ({
    id: row.id,
    name: row.fullName,
    sub: [row.department?.name, row.site?.code].filter(Boolean).join(' · ') || row.email,
    avatarUrl: row.avatarUrl,
});
const agentOption = (agent: Agent): PersonOption => ({
    id: agent.id,
    name: agent.fullName,
    sub: [agent.role?.replace(/_/g, ' '), agent.site?.code].filter(Boolean).join(' · ') || agent.email,
    avatarUrl: agent.avatarUrl,
});

/**
 * Options and selection of the Pemohon and PIC filters. Pemohon is searched on the server
 * (`/users/requesters`); PIC is filtered instantly from the queue's agents.
 */
export function usePersonFilters(
    agents: Agent[],
    requesterIds: string[],
    setRequesterIds: (ids: string[]) => void,
    assignedToIds: string[],
    setAssignedToIds: (ids: string[]) => void,
    options?: { queue?: DevQueueScope },
): PersonFilterModel {
    const { user } = useAuth();
    const [query, setQuery] = useState('');
    const debounced = useDebounce(query, 250);
    const trimmedQuery = query.trim();
    const trimmedDebounced = debounced.trim();
    const queue = options?.queue;
    const idsKey = requesterIds.slice(0, MAX_PERSON_FILTER_SELECTIONS).join(',');

    const search = useQuery<RequesterRow[]>({
        queryKey: ['users', 'requesters', queue ?? 'default', trimmedDebounced],
        queryFn: async () => (await api.get('/users/requesters', {
            params: { q: trimmedDebounced || undefined, limit: REQUESTER_LIMIT, queue },
        })).data,
        staleTime: 60_000,
    });
    // Resolves names of selected people (restored from the URL) that the search list does not contain.
    const selectedRows = useQuery<RequesterRow[]>({
        queryKey: ['users', 'requesters', 'selected', queue ?? 'default', idsKey],
        queryFn: async () => (await api.get('/users/requesters', {
            params: { ids: idsKey, limit: MAX_PERSON_FILTER_SELECTIONS, queue },
        })).data,
        enabled: requesterIds.length > 0,
        placeholderData: keepPreviousData,
        staleTime: 5 * 60_000,
    });

    const isSearchPending = trimmedQuery !== trimmedDebounced || search.isFetching;

    return useMemo(() => {
        const me: PersonOption | null = user ? { id: user.id, name: user.fullName, avatarUrl: user.avatarUrl } : null;
        const selectedOptions = (selectedRows.data ?? []).map(toOption);
        const requesterMap = new Map<string, PersonOption>();
        [...(selectedRows.data ?? []), ...(search.data ?? [])].forEach((row) => requesterMap.set(row.id, toOption(row)));
        const allKnownRequesters = Array.from(requesterMap.values());
        // While a search input change is debouncing or fetching, hide stale unselected results
        // and keep only already-selected options so users cannot click results from an older query.
        const visibleRequesters = isSearchPending
            ? selectedOptions
            : trimmedDebounced
                ? (search.data ?? []).map(toOption)
                : allKnownRequesters;
        const picList = agents.map(agentOption);
        const nameIn = (list: PersonOption[]) => (id: string) => {
            if (id === me?.id) return 'Saya';
            if (id === UNASSIGNED_ID) return 'Belum ada PIC';
            return list.find((option) => option.id === id)?.name ?? 'Pengguna';
        };
        return {
            me,
            requester: {
                selected: requesterIds, onChange: setRequesterIds, options: visibleRequesters, nameOf: nameIn(allKnownRequesters),
                onSearch: setQuery, isLoading: isSearchPending,
            },
            pic: { selected: assignedToIds, onChange: setAssignedToIds, options: picList, nameOf: nameIn(picList) },
        };
    }, [user, agents, trimmedDebounced, isSearchPending, search.data, selectedRows.data, requesterIds, setRequesterIds, assignedToIds, setAssignedToIds]);
}

import { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import { useAuth } from '@/stores/useAuth';
import type { Agent } from '../components/AgentSelectList';
import { UNASSIGNED_ID, type PersonOption } from '../components/person-filter/PersonFilterPopover';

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
): PersonFilterModel {
    const { user } = useAuth();
    const [query, setQuery] = useState('');
    const debounced = useDebounce(query, 250);
    const idsKey = requesterIds.join(',');

    const search = useQuery<RequesterRow[]>({
        queryKey: ['users', 'requesters', debounced],
        queryFn: async () => (await api.get('/users/requesters', { params: { q: debounced || undefined, limit: REQUESTER_LIMIT } })).data,
        placeholderData: keepPreviousData,
        staleTime: 60_000,
    });
    // Resolves names of selected people (restored from the URL) that the search list does not contain.
    const selectedRows = useQuery<RequesterRow[]>({
        queryKey: ['users', 'requesters', 'selected', idsKey],
        queryFn: async () => (await api.get('/users/requesters', { params: { ids: idsKey, limit: 50 } })).data,
        enabled: requesterIds.length > 0,
        staleTime: 5 * 60_000,
    });

    return useMemo(() => {
        const me: PersonOption | null = user ? { id: user.id, name: user.fullName, avatarUrl: user.avatarUrl } : null;
        const requesterMap = new Map<string, PersonOption>();
        [...(selectedRows.data ?? []), ...(search.data ?? [])].forEach((row) => requesterMap.set(row.id, toOption(row)));
        const requesterList = Array.from(requesterMap.values());
        const picList = agents.map(agentOption);
        const nameIn = (list: PersonOption[]) => (id: string) => {
            if (id === me?.id) return 'Saya';
            if (id === UNASSIGNED_ID) return 'Belum ada PIC';
            return list.find((option) => option.id === id)?.name ?? 'Pengguna';
        };
        return {
            me,
            requester: {
                selected: requesterIds, onChange: setRequesterIds, options: requesterList, nameOf: nameIn(requesterList),
                onSearch: setQuery, isLoading: search.isFetching,
            },
            pic: { selected: assignedToIds, onChange: setAssignedToIds, options: picList, nameOf: nameIn(picList) },
        };
    }, [user, agents, search.data, search.isFetching, selectedRows.data, requesterIds, setRequesterIds, assignedToIds, setAssignedToIds]);
}

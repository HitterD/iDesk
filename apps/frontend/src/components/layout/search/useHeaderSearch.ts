import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import { GROUP_LIMITS, MIN_QUERY_LENGTH, type HeaderSearchResponse } from './headerSearchModel';

/** Server results for the header search; the previous answer stays on screen while the next loads. */
export function useHeaderSearch(query: string) {
    const term = useDebounce(query.trim(), 250);
    const enabled = term.length >= MIN_QUERY_LENGTH;
    const result = useQuery<HeaderSearchResponse>({
        queryKey: ['header-search', term],
        queryFn: async () => {
            const params = new URLSearchParams({ q: term, limit: String(GROUP_LIMITS.tickets) });
            ['tickets', 'users', 'articles'].forEach((scope) => params.append('scope', scope));
            const res = await api.get(`/search?${params.toString()}`);
            return res.data;
        },
        enabled,
        placeholderData: keepPreviousData,
        staleTime: 0,
    });
    // Results of an older word must not show for a query that is now too short.
    const typedEnough = query.trim().length >= MIN_QUERY_LENGTH;
    return {
        data: typedEnough && enabled ? result.data : undefined,
        isLoading: typedEnough && (result.isFetching || term !== query.trim()),
    };
}

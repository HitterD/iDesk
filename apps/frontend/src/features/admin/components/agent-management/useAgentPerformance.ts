import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import type { AgentStats } from '@/types/admin.types';
import { withRatings, type AgentRatingsOverview } from './agent-performance';

const STATS_STALE_MS = 30_000;
const RATINGS_STALE_MS = 60_000;
const ALL_SITES = 'ALL';
const NO_STATS: AgentStats[] = [];

const withSite = (url: string, site: string): string => (site === ALL_SITES ? url : `${url}?siteCode=${encodeURIComponent(site)}`);

/** Numbers of every agent of a site, with their ratings. Search and order happen on the page: there are tens of agents, not thousands. */
export function useAgentPerformance(site: string) {
    const stats = useQuery<AgentStats[]>({
        queryKey: ['agent-stats', site],
        queryFn: async () => (await api.get(withSite('/users/agents/stats', site))).data.agents ?? [],
        staleTime: STATS_STALE_MS,
    });
    // Admins and managers only. Without it the list still works, just without stars.
    const ratings = useQuery<AgentRatingsOverview>({
        queryKey: ['agent-ratings', 'overview', site],
        queryFn: async () => (await api.get(withSite('/agent-ratings', site), { skipToast: true })).data,
        staleTime: RATINGS_STALE_MS,
    });
    const agents = useMemo(() => withRatings(stats.data ?? NO_STATS, ratings.data?.agents ?? []), [stats.data, ratings.data]);
    return { agents, isLoading: stats.isLoading, isError: stats.isError, refetch: stats.refetch };
}

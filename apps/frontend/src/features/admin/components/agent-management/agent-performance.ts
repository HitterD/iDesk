import type { AgentStats } from '@/types/admin.types';
import type { SortDirection } from './user-views';

/** Workload points one agent can carry at a time; the load bar is full there. */
export const AGENT_CAPACITY_POINTS = 50;
export const FULL_LOAD_PERCENT = 80;
const BUSY_LOAD_PERCENT = 50;
export const SLA_TARGET_PERCENT = 90;
const SLA_LOW_PERCENT = 70;
/** Side by side still fits a phone. */
export const MAX_COMPARED = 3;
export const MIN_COMPARED = 2;

export interface AgentRatingsOverview {
    agents: { agentId: string; fullName: string; average: number | null; count: number }[];
}

export interface AgentPerformance extends AgentStats {
    /** Workload points of the open tickets. */
    load: number;
    /** Average stars; null without any rating. */
    rating: number | null;
    ratingCount: number;
}

export type PerformanceSortKey = 'fullName' | 'load' | 'openTickets' | 'inProgressTickets' | 'resolvedThisMonth' | 'slaCompliance' | 'rating';
/** What people look for first: the fullest, the lowest SLA, the best rated. */
export const PERFORMANCE_FIRST_DIRECTION: Record<PerformanceSortKey, SortDirection> = {
    fullName: 'ASC', load: 'DESC', openTickets: 'DESC', inProgressTickets: 'DESC', resolvedThisMonth: 'DESC', slaCompliance: 'ASC', rating: 'DESC',
};

/** The agents one of the two warning cards points at. */
export type PerformanceFocus = 'load' | 'sla';

export const loadPercent = (load: number): number => Math.min(Math.round((load / AGENT_CAPACITY_POINTS) * 100), 100);
export const loadTone = (load: number): 'high' | 'busy' | 'calm' => {
    const percent = loadPercent(load);
    return percent >= FULL_LOAD_PERCENT ? 'high' : percent >= BUSY_LOAD_PERCENT ? 'busy' : 'calm';
};
export const slaTone = (percent: number): 'good' | 'warn' | 'bad' =>
    percent >= SLA_TARGET_PERCENT ? 'good' : percent >= SLA_LOW_PERCENT ? 'warn' : 'bad';

const FOCUS_TEST: Record<PerformanceFocus, (agent: AgentPerformance) => boolean> = {
    load: (agent) => loadTone(agent.load) === 'high',
    sla: (agent) => agent.slaCompliance < SLA_TARGET_PERCENT,
};

export function withRatings(stats: readonly AgentStats[], ratings: AgentRatingsOverview['agents']): AgentPerformance[] {
    const byAgent = new Map(ratings.map((rating) => [rating.agentId, rating]));
    return stats.map((agent) => {
        const rating = byAgent.get(agent.id);
        return { ...agent, load: agent.activeWorkloadPoints ?? 0, rating: rating?.average ?? null, ratingCount: rating?.count ?? 0 };
    });
}

/** Totals for the cards. The rating weighs every vote the same, not every agent. */
export function summarize(agents: readonly AgentPerformance[]) {
    const ratingCount = agents.reduce((sum, { rating, ratingCount: count }) => sum + (rating === null ? 0 : count), 0);
    const stars = agents.reduce((sum, { rating, ratingCount: count }) => sum + (rating ?? 0) * count, 0);
    return {
        fullLoad: agents.filter(FOCUS_TEST.load).length,
        lowSla: agents.filter(FOCUS_TEST.sla).length,
        resolved: agents.reduce((sum, agent) => sum + agent.resolvedThisMonth, 0),
        ratingCount,
        rating: ratingCount > 0 ? stars / ratingCount : null,
    };
}

interface ListOptions {
    search: string;
    focus: PerformanceFocus | null;
    sort: PerformanceSortKey;
    direction: SortDirection;
}

export function listAgents(agents: readonly AgentPerformance[], { search, focus, sort, direction }: ListOptions): AgentPerformance[] {
    const text = search.trim().toLowerCase();
    const sign = direction === 'ASC' ? 1 : -1;
    const compare = (a: AgentPerformance, b: AgentPerformance): number => {
        if (sort === 'fullName') return sign * a.fullName.localeCompare(b.fullName, 'id');
        const [left, right] = [a[sort], b[sort]];
        // Nobody rated is not a low rating: those stay at the end in both directions.
        if (left === null || right === null) return Number(left === null) - Number(right === null);
        return sign * (left - right) || a.fullName.localeCompare(b.fullName, 'id');
    };
    return agents
        .filter((agent) => (!text || `${agent.fullName} ${agent.email}`.toLowerCase().includes(text)) && (!focus || FOCUS_TEST[focus](agent)))
        .sort(compare);
}

/** Two decimals, so 4.97 is not shown as 5.0 next to a true 5.00. */
export const formatRating = (value: number | null, decimals = 2): string =>
    value === null ? '–' : value.toLocaleString('id-ID', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

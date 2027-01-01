import { describe, expect, it } from 'vitest';
import type { AgentStats } from '@/types/admin.types';
import { formatRating, listAgents, loadPercent, loadTone, summarize, withRatings, type PerformanceSortKey } from './agent-performance';

const stats = (id: string, over: Partial<AgentStats> = {}): AgentStats => ({
    id, fullName: `CONTOH ${id}`, email: `${id}@x.test`, role: 'AGENT', openTickets: 0, inProgressTickets: 0,
    resolvedThisWeek: 0, resolvedThisMonth: 0, resolvedTotal: 0, slaCompliance: 100, ...over,
});
const AGENTS = withRatings(
    [stats('A', { activeWorkloadPoints: 10, slaCompliance: 0, resolvedThisMonth: 4 }), stats('B', { activeWorkloadPoints: 42, resolvedThisMonth: 1 }), stats('C', { slaCompliance: 89 })],
    [{ agentId: 'A', fullName: 'CONTOH A', average: 5, count: 1 }, { agentId: 'B', fullName: 'CONTOH B', average: 4, count: 3 }],
);
const ids = (sort: PerformanceSortKey, direction: 'ASC' | 'DESC', focus: 'load' | 'sla' | null = null, search = '') =>
    listAgents(AGENTS, { search, focus, sort, direction }).map(({ id }) => id);

describe('agent performance', () => {
    it('puts the fullest load first and keeps a full bar at 100%', () => {
        expect(ids('load', 'DESC')).toEqual(['B', 'A', 'C']);
        expect(loadPercent(80)).toBe(100);
        expect([loadTone(40), loadTone(39), loadTone(10)]).toEqual(['high', 'busy', 'calm']);
    });

    it('treats 0% SLA as the lowest, not as missing', () => {
        expect(ids('slaCompliance', 'ASC')).toEqual(['A', 'C', 'B']);
        expect(ids('load', 'DESC', 'sla')).toEqual(['A', 'C']);
    });

    it('keeps agents without a rating at the end in both directions', () => {
        expect(ids('rating', 'DESC')).toEqual(['A', 'B', 'C']);
        expect(ids('rating', 'ASC')).toEqual(['B', 'A', 'C']);
    });

    it('finds an agent by name or email', () => {
        expect(ids('fullName', 'ASC', null, ' b@X ')).toEqual(['B']);
    });

    it('counts who needs attention and weighs every rating the same', () => {
        expect(summarize(AGENTS)).toEqual({ fullLoad: 1, lowSla: 2, resolved: 5, ratingCount: 4, rating: 4.25 });
        expect(summarize([]).rating).toBeNull();
    });

    it('shows ratings to two decimals so a 4.97 is not mistaken for 5.0', () => {
        expect([formatRating(4.97), formatRating(5), formatRating(null)]).toEqual(['4,97', '5,00', '–']);
    });
});

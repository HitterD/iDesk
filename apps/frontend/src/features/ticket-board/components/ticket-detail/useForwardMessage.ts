import { useQueries, useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import { buildReplyForm } from '@/lib/ticketReplyForm';
import type { MentionUser } from './MentionPicker';

/** A ticket a message can be forwarded to, as GET /tickets/paginated lists it. */
export interface ForwardTarget {
    id: string;
    ticketNumber?: string;
    title: string;
    status: string;
}

const SEARCH_DEBOUNCE_MS = 300;
const TARGET_PAGE_SIZE = 8;
/** Closed tickets refuse replies, so they are not offered. */
const CLOSED_STATUSES = new Set(['CLOSED', 'CANCELLED']);

export const targetLabel = (target: Pick<ForwardTarget, 'id' | 'ticketNumber'>) =>
    `#${target.ticketNumber || target.id.slice(0, 8)}`;

/**
 * Tickets the viewer may write in, newest first, filtered by the search box. The list endpoint already
 * limits requesters to their own tickets; staff search across teams, like the command palette.
 */
export function useForwardTargets({ query, currentTicketId, isStaff, enabled }: {
    query: string;
    currentTicketId: string;
    isStaff: boolean;
    enabled: boolean;
}) {
    const search = useDebounce(query.trim(), SEARCH_DEBOUNCE_MS);
    return useQuery({
        queryKey: ['forward-targets', search, isStaff],
        queryFn: async ({ signal }) => {
            const res = await api.get('/tickets/paginated', {
                params: { search: search || undefined, limit: TARGET_PAGE_SIZE, page: 1, ...(isStaff ? { allTeams: true } : {}) },
                signal,
            });
            const rows: ForwardTarget[] = Array.isArray(res.data?.data) ? res.data.data : [];
            return rows.filter((row) => row.id !== currentTicketId && !CLOSED_STATUSES.has(row.status));
        },
        enabled,
        staleTime: 30000,
    });
}

const MENTION_STALE_MS = 5 * 60 * 1000;

export interface ForwardMentionCandidates {
    /** Everyone who may be mentioned in at least one picked ticket, by name. */
    people: MentionUser[];
    /** Who may be mentioned in each picked ticket (a mention only goes where the server allows it). */
    allowedIn: (targetId: string) => ReadonlySet<string>;
    isLoading: boolean;
}

/**
 * People who can be @mentioned in the picked tickets, read from each ticket's own mention list
 * (the same cache the composer's @ picker uses). A forward to two tickets mentions each person only
 * where they belong.
 */
export function useForwardMentionCandidates(targets: ForwardTarget[]): ForwardMentionCandidates {
    const results = useQueries({
        queries: targets.map((target) => ({
            queryKey: ['ticket', target.id, 'mention-candidates'],
            queryFn: async (): Promise<MentionUser[]> => (await api.get(`/tickets/${target.id}/mention-candidates`)).data ?? [],
            staleTime: MENTION_STALE_MS,
        })),
    });
    const byTarget = new Map(targets.map((target, i) => [target.id, new Set((results[i]?.data ?? []).map((user) => user.id))]));
    const people = [...new Map(results.flatMap((result) => result.data ?? []).map((user) => [user.id, user])).values()]
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    return {
        people,
        allowedIn: (targetId) => byTarget.get(targetId) ?? new Set<string>(),
        isLoading: results.some((result) => result.isLoading),
    };
}

export interface ForwardResult {
    sent: ForwardTarget[];
    failed: ForwardTarget[];
}

export interface ForwardPayload {
    content: string;
    mentionedUserIds: string[];
}

/** Sends the forward as a public reply to each ticket; one refusal does not stop the others. */
export async function sendForward(targets: ForwardTarget[], payloadFor: (target: ForwardTarget) => ForwardPayload): Promise<ForwardResult> {
    const outcomes = await Promise.allSettled(targets.map((target) => {
        const { content, mentionedUserIds } = payloadFor(target);
        return api.post(
            `/tickets/${target.id}/reply`,
            buildReplyForm({ content, isInternal: false, mentionedUserIds }),
            { headers: { 'Content-Type': 'multipart/form-data' }, skipToast: true },
        );
    }));
    return {
        sent: targets.filter((_, i) => outcomes[i].status === 'fulfilled'),
        failed: targets.filter((_, i) => outcomes[i].status === 'rejected'),
    };
}

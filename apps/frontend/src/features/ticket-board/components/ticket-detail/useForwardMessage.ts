import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import { buildReplyForm } from '@/lib/ticketReplyForm';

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

export interface ForwardResult {
    sent: ForwardTarget[];
    failed: ForwardTarget[];
}

/** Sends the forward as a public reply to each ticket; one refusal does not stop the others. */
export async function sendForward(targets: ForwardTarget[], content: string): Promise<ForwardResult> {
    const outcomes = await Promise.allSettled(targets.map((target) => api.post(
        `/tickets/${target.id}/reply`,
        buildReplyForm({ content, isInternal: false }),
        { headers: { 'Content-Type': 'multipart/form-data' }, skipToast: true },
    )));
    return {
        sent: targets.filter((_, i) => outcomes[i].status === 'fulfilled'),
        failed: targets.filter((_, i) => outcomes[i].status === 'rejected'),
    };
}

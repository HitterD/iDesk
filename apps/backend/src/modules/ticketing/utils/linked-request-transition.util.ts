import { TicketStatus } from '../entities/ticket.entity';

/** Why a linked request step could not move its ticket. */
export type LinkedMoveBlock = 'FINAL' | 'RESOLVED';

/**
 * What a linked request step does to its ticket's status:
 * - `stay`: nothing to do (no target, already there, or another request on the ticket still holds it);
 * - `move`: the ticket goes to the target;
 * - `blocked`: the target is refused; a strict step (request-flow, same transaction) fails with `LINKED_MOVE_CONFLICT`.
 */
export type LinkedMove = { kind: 'stay' } | { kind: 'move' } | { kind: 'blocked'; reason: LinkedMoveBlock };

export interface LinkedMoveInput {
    from: TicketStatus;
    /** Target after settling other requests on the ticket; undefined = nothing to do. */
    target: TicketStatus | undefined;
    /** The requester reported an issue: a RESOLVED ticket goes back to the agent (as a dispute). */
    reopenResolved: boolean;
    /**
     * A request-flow step inside the request's own transaction. The request is the source of truth there: a RESOLVED
     * ticket whose request is still in review/approval is stale and is taken back to IN_PROGRESS.
     */
    strict: boolean;
}

/** 409 text per cause (B5): the old "Status tiket berubah" was shown even when nothing had changed. */
export const LINKED_MOVE_CONFLICT: Record<LinkedMoveBlock, string> = {
    FINAL: 'Tiket sudah ditutup atau dibatalkan, jadi langkah ini tidak dapat dijalankan.',
    RESOLVED: 'Tiket sudah Resolved. Selesaikan lewat tahap akhir permintaan atau batalkan permintaannya.',
};

const FINAL_STATUSES: readonly TicketStatus[] = [TicketStatus.CLOSED, TicketStatus.CANCELLED];

/**
 * CLOSED and CANCELLED are final. A RESOLVED ticket waits for the requester: it may still be closed (confirmed),
 * cancelled (request rejected or withdrawn, B4), reopened when an issue is reported, or taken back by a strict
 * request-flow step; nothing else moves it, so a late legacy rejection or a retried resume cannot reopen it.
 */
export function decideLinkedMove({ from, target, reopenResolved, strict }: LinkedMoveInput): LinkedMove {
    if (!target || from === target) return { kind: 'stay' };
    if (reopenResolved && from !== TicketStatus.RESOLVED) return { kind: 'stay' };
    if (FINAL_STATUSES.includes(from)) return { kind: 'blocked', reason: 'FINAL' };
    if (from !== TicketStatus.RESOLVED) {
        // Outside request-flow only a ticket waiting on the request resumes; one an agent already moved on is left alone.
        if (!strict && target === TicketStatus.IN_PROGRESS && from !== TicketStatus.WAITING_VENDOR) return { kind: 'stay' };
        return { kind: 'move' };
    }
    if (target === TicketStatus.CLOSED || target === TicketStatus.CANCELLED) return { kind: 'move' };
    if (target === TicketStatus.IN_PROGRESS && (reopenResolved || strict)) return { kind: 'move' };
    return { kind: 'blocked', reason: 'RESOLVED' };
}

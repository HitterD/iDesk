import type { EntityManager } from 'typeorm';
import { TicketStatus } from '../entities/ticket.entity';

/** Request statuses after which a request no longer holds its ticket (shared with the linked-request mirror). */
export const HARDWARE_ENDED_STATUSES: readonly string[] = ['REJECTED', 'CANCELLED', 'COMPLETED', 'CLOSED'];
export const EFORM_ENDED_STATUSES: readonly string[] = ['CONFIRMED', 'REJECTED', 'CANCELLED'];
/** Work done, the requester is asked to confirm: closing the ticket finalises the request (RequestFlowFinalizer). */
const AWAITING_STATUSES: readonly string[] = ['AWAITING_USER_CONFIRMATION', 'AWAITING_CONFIRMATION'];

/**
 * Where the request behind a ticket stands, as the ticket side needs it:
 * - `none`: not a request-flow ticket;
 * - `ended`: finished, rejected or cancelled;
 * - `awaiting`: done by IT, waiting for the requester;
 * - `running`: still in review, approval, procurement, installation or fulfilment.
 */
export type RequestFlowState = 'none' | 'ended' | 'awaiting' | 'running';

export const REQUEST_FLOW_MESSAGES = {
    /** B2: an agent's RESOLVED/CLOSED on a running request ticket; the UI opens the final step instead. */
    finalStepRequired: 'Tiket permintaan diselesaikan lewat tahap akhir (Hardware: pemasangan, E-Form: pemberian akses). Buka tahap akhir dari tombol Resolved.',
    stillRunning: 'Permintaan pada tiket ini masih berjalan. Batalkan permintaannya atau tunggu IT menyelesaikan tahap akhir.',
} as const;

/** Error code the client uses to open the final-step form when an agent picks Resolved. */
export const REQUEST_FLOW_FINAL_STEP_CODE = 'REQUEST_FLOW_FINAL_STEP_REQUIRED';

export async function requestFlowState(manager: Pick<EntityManager, 'query'> | null | undefined, ticketId: string): Promise<RequestFlowState> {
    // Same tolerance as `isNonSlaTicket`: a manager without raw queries (unit doubles) means no flow.
    if (!manager || typeof manager.query !== 'function') return 'none';
    const rows: { hw: string | null; ef: string | null }[] = await manager.query(
        `SELECT h.status::text AS hw, e.status::text AS ef
           FROM request_flows rf
           LEFT JOIN hardware_requests h ON h.id = rf."hardwareRequestId"
           LEFT JOIN eform_requests e ON e.id = rf."eformRequestId"
          WHERE rf."ticketId" = $1
          LIMIT 1`,
        [ticketId],
    );
    const row = rows?.[0];
    if (!row) return 'none';
    const status = row.hw ?? row.ef;
    if (!status) return 'ended';
    const ended = row.hw ? HARDWARE_ENDED_STATUSES : EFORM_ENDED_STATUSES;
    if (ended.includes(status)) return 'ended';
    return AWAITING_STATUSES.includes(status) ? 'awaiting' : 'running';
}

/** B2: statuses an agent may not set by hand while the request behind the ticket still runs. */
const FLOW_GUARDED_TARGETS: readonly TicketStatus[] = [TicketStatus.RESOLVED, TicketStatus.CLOSED];

export function isFlowGuardedTarget(status: TicketStatus | undefined | null): boolean {
    return Boolean(status && FLOW_GUARDED_TARGETS.includes(status));
}

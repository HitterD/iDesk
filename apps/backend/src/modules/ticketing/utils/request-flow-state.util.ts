import type { EntityManager } from 'typeorm';
import type { ApprovalRoute } from '../../request-flow/domain/approval-route';
import { phaseOf, type FlowPhase } from '../../request-flow/domain/flow-phase';
import type { RequestKind } from '../../request-flow/domain/request-kind';
import { TicketStatus } from '../entities/ticket.entity';

/** Request statuses after which a request no longer holds its ticket (shared with the linked-request mirror). */
export const HARDWARE_ENDED_STATUSES: readonly string[] = ['REJECTED', 'CANCELLED', 'COMPLETED', 'CLOSED'];
export const EFORM_ENDED_STATUSES: readonly string[] = ['CONFIRMED', 'REJECTED', 'CANCELLED'];
/** Work done, the requester is asked to confirm: closing the ticket finalises the request (RequestFlowFinalizer). */
const AWAITING_STATUSES: readonly string[] = ['AWAITING_USER_CONFIRMATION', 'AWAITING_CONFIRMATION'];
const AGREED_SCHEDULE_STATUSES: readonly string[] = ['CONFIRMED', 'IN_PROGRESS', 'DONE'];

/**
 * Where the request behind a ticket stands, as the ticket side needs it:
 * - `none`: not a request-flow ticket;
 * - `ended`: finished, rejected or cancelled;
 * - `awaiting`: done by IT, waiting for the requester;
 * - `running`: still in review, approval, procurement, installation or fulfilment.
 */
export type RequestFlowState = 'none' | 'ended' | 'awaiting' | 'running';

export interface RequestFlowSummary {
    state: RequestFlowState;
    phase: FlowPhase | null;
    slotsOffered: boolean;
}

export const REQUEST_FLOW_MESSAGES = {
    /** B2: an agent's RESOLVED/CLOSED on a running request ticket; the UI opens the final step instead. */
    finalStepRequired: 'Tiket permintaan diselesaikan lewat tahap akhir sesuai alur permintaan yang berjalan.',
    stillRunning: 'Permintaan pada tiket ini masih berjalan. Batalkan permintaannya atau tunggu IT menyelesaikan tahap akhir.',
} as const;

/** Error code the client uses to open the final-step form when an agent picks Resolved. */
export const REQUEST_FLOW_FINAL_STEP_CODE = 'REQUEST_FLOW_FINAL_STEP_REQUIRED';

const PHASE_FINAL_STEP_MESSAGES: Partial<Record<FlowPhase, string>> = {
    draft: 'Belum bisa diselesaikan: menunggu pemohon memeriksa, menandatangani, dan mengirim draf.',
    review: 'Belum bisa diselesaikan: tinjau permintaan terlebih dahulu.',
    upload: 'Belum bisa diselesaikan: menunggu form ber-TTD.',
    appr_mgr: 'Belum bisa diselesaikan: menunggu persetujuan atasan.',
    appr_gm: 'Belum bisa diselesaikan: menunggu persetujuan GM.',
    procure: 'Belum bisa diselesaikan: catat pembelian barang terlebih dahulu.',
    delivery: 'Belum bisa diselesaikan: tandai barang tiba terlebih dahulu.',
    install: 'Tiket permintaan diselesaikan lewat tahap akhir pemasangan (catat kode aset dan tanda tangan).',
    fulfill: 'Tiket permintaan diselesaikan lewat tahap akhir pemberian akses.',
    confirm: 'Belum bisa diselesaikan: menunggu konfirmasi pemohon.',
};

export function finalStepRequiredMessage(phase: FlowPhase | null, slotsOffered = false): string {
    if (phase === 'schedule') {
        return slotsOffered
            ? 'Belum bisa diselesaikan: menunggu pemohon memilih jadwal.'
            : 'Belum bisa diselesaikan: usulkan jadwal pemasangan dulu.';
    }
    return (phase && PHASE_FINAL_STEP_MESSAGES[phase]) || REQUEST_FLOW_MESSAGES.finalStepRequired;
}

interface RawFlowStateRow {
    kind?: RequestKind | null;
    hw: string | null;
    ef: string | null;
    route?: ApprovalRoute | null;
    returnedReason?: string | null;
    managerSigned?: boolean;
    gmSigned?: boolean;
    hasOpenSchedule?: boolean;
    slotsOffered?: boolean;
    scheduleStatus?: string | null;
}

export async function requestFlowSummary(
    manager: Pick<EntityManager, 'query'> | null | undefined,
    ticketId: string,
): Promise<RequestFlowSummary> {
    // Same tolerance as `isNonSlaTicket`: a manager without raw queries (unit doubles) means no flow.
    if (!manager || typeof manager.query !== 'function') return { state: 'none', phase: null, slotsOffered: false };
    const rows: RawFlowStateRow[] = await manager.query(
        `SELECT rf.kind::text AS kind,
                h.status::text AS hw,
                e.status::text AS ef,
                rf.route::text AS route,
                rf."returnedReason" AS "returnedReason",
                CASE WHEN h.id IS NOT NULL
                    THEN EXISTS (SELECT 1 FROM hardware_request_activities a WHERE a."requestId" = h.id AND a."action"::text = 'UPDATED' AND a."metadata"::jsonb->>'step' = 'MANAGER')
                    ELSE EXISTS (SELECT 1 FROM eform_approvals p WHERE p."eformRequestId" = e.id AND p."role" = 'MANAGER' AND p."action" = 'APPROVED') END AS "managerSigned",
                CASE WHEN h.id IS NOT NULL
                    THEN EXISTS (SELECT 1 FROM hardware_request_activities a WHERE a."requestId" = h.id AND a."action"::text = 'UPDATED' AND a."metadata"::jsonb->>'step' = 'GM')
                    ELSE (e."gmApprovedAt" IS NOT NULL OR EXISTS (SELECT 1 FROM eform_approvals p WHERE p."eformRequestId" = e.id AND p."role" = 'GM' AND p."action" = 'APPROVED')) END AS "gmSigned",
                (SELECT s.status::text FROM installation_schedules s
                  WHERE s."requestId" = h.id
                    AND s.status::text NOT IN ('RESCHEDULED', 'CANCELLED')
                    AND NOT (s.status::text = 'DONE' AND h.status::text = 'INSTALLATION')
                  ORDER BY s."createdAt" DESC LIMIT 1) AS "scheduleStatus"
           FROM request_flows rf
           LEFT JOIN hardware_requests h ON h.id = rf."hardwareRequestId"
           LEFT JOIN eform_requests e ON e.id = rf."eformRequestId"
          WHERE rf."ticketId" = $1
          LIMIT 1`,
        [ticketId],
    );
    const row = rows?.[0];
    if (!row) return { state: 'none', phase: null, slotsOffered: false };
    const status = row.hw ?? row.ef;
    if (!status) return { state: 'ended', phase: null, slotsOffered: false };
    const kind: RequestKind = row.kind ?? (row.hw ? 'HARDWARE' : 'EFORM');
    const scheduleStatus = row.scheduleStatus ?? null;
    const hasOpenSchedule = Boolean(row.hasOpenSchedule) || Boolean(scheduleStatus && AGREED_SCHEDULE_STATUSES.includes(scheduleStatus));
    const slotsOffered = Boolean(row.slotsOffered) || scheduleStatus === 'PROPOSED_AWAITING_USER';
    const phase = phaseOf(kind, status, {
        hasOpenSchedule,
        route: row.route ?? null,
        signed: { manager: Boolean(row.managerSigned), gm: Boolean(row.gmSigned) },
        returnedReason: row.returnedReason ?? null,
    });
    const ended = row.hw ? HARDWARE_ENDED_STATUSES : EFORM_ENDED_STATUSES;
    if (ended.includes(status)) return { state: 'ended', phase, slotsOffered };
    return { state: AWAITING_STATUSES.includes(status) ? 'awaiting' : 'running', phase, slotsOffered };
}

export async function requestFlowState(manager: Pick<EntityManager, 'query'> | null | undefined, ticketId: string): Promise<RequestFlowState> {
    return (await requestFlowSummary(manager, ticketId)).state;
}

/** B2: statuses an agent may not set by hand while the request behind the ticket still runs. */
const FLOW_GUARDED_TARGETS: readonly TicketStatus[] = [TicketStatus.RESOLVED, TicketStatus.CLOSED];

export function isFlowGuardedTarget(status: TicketStatus | undefined | null): boolean {
    return Boolean(status && FLOW_GUARDED_TARGETS.includes(status));
}

/**
 * Selection rules for the one-off reconciliation of requests whose ticket was closed before the request flow ended
 * (the ticket guards B2/B3 did not exist yet). Pure, so the script and its unit test share one definition.
 */

export const RECONCILE_DATE = '2026-12-05';
export const RECONCILE_REASON = `Dibatalkan otomatis: tiket sudah ditutup sebelum alur selesai (rekonsiliasi ${RECONCILE_DATE})`;

/** Ticket statuses that end a ticket for good. */
export const FINAL_TICKET_STATUSES: readonly string[] = ['CLOSED', 'CANCELLED'];

/**
 * Request statuses that are still "running". The confirmation states are left out on purpose: a ticket closing by
 * itself while the requester has not answered is the normal auto-close, not a stuck request.
 */
export const RUNNING_HARDWARE_STATUSES: readonly string[] = [
    'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'PROCUREMENT', 'AWAITING_DELIVERY', 'INSTALLATION',
];
export const RUNNING_EFORM_STATUSES: readonly string[] = [
    'PENDING_REVIEW', 'PENDING_MANAGER', 'PENDING_GM', 'PENDING_ICT',
];

export type StuckKind = 'HARDWARE' | 'EFORM';

export interface StuckCandidate {
    kind: StuckKind;
    flowId: string;
    requestId: string;
    ticketNumber: string;
    requestStatus: string;
    ticketStatus: string;
    createdAt: Date;
    requester: string;
}

export function isStuck(kind: StuckKind, requestStatus: string, ticketStatus: string): boolean {
    const running = kind === 'HARDWARE' ? RUNNING_HARDWARE_STATUSES : RUNNING_EFORM_STATUSES;
    return running.includes(requestStatus) && FINAL_TICKET_STATUSES.includes(ticketStatus);
}

/** Keeps only the stuck rows, oldest first, so the printed list is stable. */
export function selectStuck(rows: readonly StuckCandidate[]): StuckCandidate[] {
    return rows
        .filter((r) => isStuck(r.kind, r.requestStatus, r.ticketStatus))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.ticketNumber.localeCompare(b.ticketNumber));
}

const csvCell = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(rows: readonly StuckCandidate[]): string {
    const head = 'nomor_tiket,jenis,status_request,status_tiket,tanggal_dibuat,pemohon';
    const lines = rows.map((r) => [r.ticketNumber, r.kind === 'HARDWARE' ? 'Hardware' : 'E-Form', r.requestStatus, r.ticketStatus, r.createdAt.toISOString().slice(0, 10), r.requester].map(csvCell).join(','));
    return [head, ...lines].join('\n') + '\n';
}

export function toMarkdown(rows: readonly StuckCandidate[]): string {
    const head = '| Nomor tiket | Jenis | Status request | Status tiket | Dibuat | Pemohon |\n|---|---|---|---|---|---|';
    const lines = rows.map((r) => `| ${r.ticketNumber} | ${r.kind === 'HARDWARE' ? 'Hardware' : 'E-Form'} | ${r.requestStatus} | ${r.ticketStatus} | ${r.createdAt.toISOString().slice(0, 10)} | ${r.requester.replace(/\|/g, '/')} |`);
    return [head, ...lines].join('\n') + '\n';
}

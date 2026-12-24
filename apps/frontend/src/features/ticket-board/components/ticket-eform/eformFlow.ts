import { closureLabel, type SignedUploadVersion } from '../request-flow/flowTypes';

/** Mirrors EFormTicketPhase (backend ticketing/utils/ticket-activity.util.ts). */
export type EFormTicketPhase =
    | 'PROPOSED' | 'DECLINED' | 'WITHDRAWN' | 'SUBMITTED' | 'UPLOADED' | 'REVISION_REQUESTED'
    | 'MANAGER_APPROVED' | 'GM_APPROVED' | 'GRANTED' | 'REJECTED'
    | 'REVIEWED' | 'SIGNED' | 'RETURNED' | 'REMINDED' | 'FULFILLED' | 'CONFIRMED' | 'ISSUE_REPORTED' | 'CLOSED_WITHOUT_ACCESS' | 'DOCUMENT_REPAIRED';

export type EFormStatus =
    | 'DRAFT' | 'AWAITING_SIGNED_UPLOAD' | 'PENDING_REVIEW' | 'PENDING_MANAGER' | 'PENDING_GM' | 'PENDING_ICT' | 'AWAITING_CONFIRMATION'
    | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
export type EFormType = 'VPN' | 'WEBSITE' | 'NETWORK' | 'FLASHDISK' | 'EMAIL' | 'SYNOLOGY_NAS';

/** What a ticket knows about one e-form request proposed from it (backend TicketEFormSummary). */
export interface TicketEFormRequest {
    id: string;
    code: string;
    /** Running document number once submitted, e.g. F/ICT/04/0012. */
    documentNumber?: string | null;
    formType: EFormType;
    status: EFormStatus;
    approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
    signedUploads?: SignedUploadVersion[];
    note: string;
    requesterId: string;
    proposedBy: { id: string; name: string } | null;
    approverName: string | null;
    /** Whether the GM approves after the manager; absent from older payloads (then the per-type default). */
    requiresGm?: boolean;
    rejectionReason: string | null;
    administrativeClosureReason?: string;
    /** Closed without a new signed form, but the access given earlier still stands. */
    accessKept?: boolean;
    createdAt: string;
    submittedAt: string | null;
    resolvedAt: string | null;
}

/** Synology access skips the manager (and so the GM): it goes from the requester straight to ICT. Only VPN needs the GM. */
const skipsManager = (type: EFormType) => type === 'SYNOLOGY_NAS';

interface FlowStep { label: string; statuses: EFormStatus[] }

/** Steps the ticket shows for this access type. */
export function flowSteps(type: EFormType, requiresGm: boolean = type === 'VPN'): FlowStep[] {
    return [
        { label: 'Tanda tangan pemohon', statuses: ['DRAFT', 'PENDING_REVIEW'] },
        ...(skipsManager(type) ? [] : [
            { label: 'Persetujuan atasan', statuses: ['PENDING_MANAGER'] as EFormStatus[] },
            ...(requiresGm ? [{ label: 'Persetujuan GM', statuses: ['PENDING_GM'] as EFormStatus[] }] : []),
        ]),
        { label: 'Proses ICT', statuses: ['PENDING_ICT'] },
        { label: 'Akses aktif', statuses: ['AWAITING_CONFIRMATION', 'CONFIRMED'] },
    ];
}

export const isStopped = (status: EFormStatus) => status === 'REJECTED' || status === 'CANCELLED';

/** Index of the current step (the last one once access is active); -1 for a stopped request. */
export function currentStep(type: EFormType, status: EFormStatus, requiresGm?: boolean): number {
    if (isStopped(status)) return -1;
    return flowSteps(type, requiresGm).findIndex((step) => step.statuses.includes(status));
}

/** One-line state for the requester and the agent alike. */
export function statusSentence(request: Pick<TicketEFormRequest, 'status' | 'approverName' | 'administrativeClosureReason' | 'accessKept'>): string {
    switch (request.status) {
        case 'DRAFT': return 'Menunggu pemohon melengkapi & tanda tangan';
        case 'AWAITING_SIGNED_UPLOAD': return 'Menunggu form ber-TTD';
        case 'PENDING_REVIEW': return 'Menunggu review IT';
        case 'PENDING_MANAGER': return request.approverName ? `Menunggu persetujuan ${request.approverName}` : 'Menunggu persetujuan atasan';
        case 'PENDING_GM': return 'Menunggu persetujuan GM';
        case 'PENDING_ICT': return 'Sedang disiapkan tim ICT';
        case 'AWAITING_CONFIRMATION': return 'Akses diberikan, menunggu konfirmasi pemohon';
        case 'CONFIRMED': return 'Akses sudah aktif';
        case 'REJECTED': return 'Ditolak';
        case 'CANCELLED': return request.administrativeClosureReason?.trim() ? closureLabel(request) : 'Tidak dilanjutkan';
        default: return request.status;
    }
}

/** ICT's next step, shown to the agent in the ticket; the work happens on the e-form page. */
export const staffTodo = (request: Pick<TicketEFormRequest, 'status'>): string | null =>
    request.status === 'PENDING_GM' ? 'Unggah TTD GM' : request.status === 'PENDING_ICT' ? 'Proses akses' : null;

/** VPN needs as the e-form page offers them (VPN_NEED_OPTIONS ids in EformAccessCreatePage). */
export const VPN_NEEDS = ['Remote PC Kantor', 'Akses Jaringan Kantor'] as const;

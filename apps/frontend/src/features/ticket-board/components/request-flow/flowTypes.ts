import type { RequestKind } from './requestKind';

/** Mirrors the backend read model (GET /request-flow/:ticketId): what the request ticket page renders from. */
export type FlowPhase =
    | 'draft' | 'review' | 'upload' | 'appr_mgr' | 'appr_gm' | 'procure' | 'delivery' | 'schedule' | 'install' | 'fulfill' | 'confirm' | 'done' | 'rejected';

export interface SignedUploadFileMeta {
    id: string;
    storedName?: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    /** iDesk printed a changed document number over the one on the paper (`from`). */
    numberUpdate?: { from: string; to: string; at: string };
    /** The file as uploaded, kept when the number was rewritten. */
    original?: { id: string; sizeBytes: number };
    /** The chat file this is a copy of, and who sent it. */
    chat?: { path: string; senderName: string };
}

export interface SignedUploadVersion {
    id: string;
    version: number;
    /** STALE: the answers changed after this version was signed; `revisionReason` says which. DISCARDED: a file that is not used; the server sends it to ICT only. */
    status: 'PENDING_REVIEW' | 'REVISION_REQUESTED' | 'VALIDATED' | 'SUPERSEDED' | 'STALE' | 'DISCARDED';
    revisionReason: string | null;
    uploadedById: string;
    uploadedByName?: string | null;
    reviewedById: string | null;
    reviewedByName?: string | null;
    reviewedAt: string | null;
    createdAt: string;
    files: SignedUploadFileMeta[];
}
export type ApprovalRoute = 'NONE' | 'MANAGER' | 'MANAGER_GM';
export type HardwareSource = 'ANNUAL_BUDGET' | 'NON_BUDGET' | 'IT_STOCK';
export type ViewerRoleInFlow = 'REQUESTER' | 'APPROVER_CURRENT' | 'APPROVER' | 'ICT' | 'OBSERVER';

export interface FlowItem {
    id: string; name: string; quantity: number; note: string | null; recipient: string;
    catalogId: string | null; fields: Record<string, unknown>;
    /** False for accessories: no asset code is required. */
    assetTracked?: boolean;
    /** True when the technician may report the unit as having no asset code. */
    codeWaivable?: boolean;
    deliveryStatus: string; procurementDecision: string | null;
    vendor: string | null; actualCost: string | null; invoiceNumber: string | null; invoiceDate: string | null;
}

export interface FlowSchedule {
    id: string;
    slots: { start: string; end: string }[];
    /** Index into `slots` the requester chose; null while none is chosen. */
    chosen: number | null;
    technicianName: string | null;
    /** The only person who may start the installation. */
    technicianId: string | null;
    status: string;
    resched: number;
    note: string | null;
}

export interface FlowRevision {
    version: number; kind: 'GEN' | 'DIG' | 'IMP' | 'FIN'; label: string; actorName: string; createdAt: string;
    /** An imported paper signature whose scan (the signed form as received) can be opened. */
    hasScan?: boolean;
    /** The signed form a final version was made from. */
    signedForm?: { kind: 'UPLOAD' | 'SCAN'; version: number; uploadId?: string; fileNames: string[]; receivedAt: string };
    /** A final version whose PDF was kept: it can still be opened after a newer one replaced it. */
    hasPdf?: boolean;
    /** Why ICT made this final version again. */
    correctionReason?: string;
}

export interface RequestFlowView {
    kind: RequestKind;
    phase: FlowPhase;
    phaseLabel: string;
    administrativeClosureReason?: string;
    /** Closed without a new signed form, but the access given earlier still stands. */
    accessKept?: boolean;
    phaseSince?: string | null;
    installScheduledAt?: string | null;
    installScheduleMissed?: boolean;
    route: ApprovalRoute | null;
    signerRuleVersion?: 'VPN_2027' | null;
    signerPolicy?: 'STANDARD' | 'GM_ONLY' | 'OPTIONAL' | null;
    managerId: string | null;
    kadivId?: string | null;
    approvals?: { role: 'MANAGER' | 'KADIV' | 'GM'; label: string; name: string; jobTitle?: string | null; signed: boolean; signedAt: string | null }[];
    gmId: string | null;
    hardwareSource: HardwareSource | null;
    returnedReason: string | null;
    rescheduleCount: number;
    documentVersion: number;
    revisions: FlowRevision[];
    viewerRoleInFlow: ViewerRoleInFlow;
    canCancel?: boolean;
    /** Staff who filed this request on the requester's behalf; absent when the requester filed it. */
    createdBy?: { id: string; fullName: string } | null;
    /** E-Form only: the access is given and the ticket is RESOLVED until it closes by itself. */
    resolved?: { autoCloseAt: string | null };
    /** E-Form only: who gave the access last, and when. */
    grantedBy?: { name: string; at: string };
    /** E-Form only: the requester reported the access does not work and ICT has to fix it. */
    accessIssue?: { note: string; byName: string; at: string };
    hardware?: {
        /** The hardware request id: scheduling and install endpoints are keyed by it. */
        requestId: string;
        requestNumber: string; division: string; justification?: string; recipients: string[]; items: FlowItem[];
        schedule: FlowSchedule | null; assets: { code: string; itemId: string }[];
        directHandover?: boolean;
    };
    eform?: {
        formType: string; documentNumber: string; startDate: string; endDate: string | null;
        approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
        /** False: nobody had to sign this request, so ICT works without a signed form; one may still be uploaded. */
        needsSignedForm?: boolean;
        /** The viewer may bring in or replace the signed form now; decided by the server. */
        canChangeSignedForm?: boolean;
        /** The viewer must check, sign and submit this draft; decided by the server (the requester, also when they are ICT). */
        canSubmitDraft?: boolean;
        /** The viewer may correct the final document now; decided by the server. */
        canRepairDocument?: boolean;
        signedUploads?: SignedUploadVersion[];
        /** What IT wrote to the requester; the server sends it only to the requester and IT. */
        ictNote?: string;
        fields: Record<string, string>; answers?: { department: string; division?: string; jobTitle?: string; screenshots: string[]; nasSelections: unknown[]; selectedNasServers: string[] }; hasCredentials: boolean; requiresGm: boolean;
    };
}

/** The newest signed form that says something about the request; a discarded file (only IT gets those) does not. */
export const latestSignedForm = (view: Pick<RequestFlowView, 'eform'>): SignedUploadVersion | undefined => view.eform?.signedUploads?.find((u) => u.status !== 'DISCARDED');

/** Only the requester signs a draft ICT prepared; an ICT requester has the ICT role in the flow, so the role alone is not enough. */
export const canSubmitDraft = (view: Pick<RequestFlowView, 'eform' | 'viewerRoleInFlow'>): boolean =>
    view.eform?.canSubmitDraft ?? view.viewerRoleInFlow === 'REQUESTER';

/** A print-and-sign e-form on which nobody had to sign: no form to wait for, the final document is the system form. */
export const needsNoSignedForm = (view?: Pick<RequestFlowView, 'eform'> | null): boolean =>
    view?.eform?.approvalMode === 'PAPER_UPLOAD' && view.eform.needsSignedForm === false;

/** A requester can ask for another install time at most this many times. */
export const RESCHEDULE_LIMIT = 3;

export const CLOSED_WITHOUT_ACCESS_LABEL = 'Ditutup tanpa pemberian akses';
export const CLOSED_KEEPING_ACCESS_LABEL = 'Ditutup tanpa form ber-TTD baru';

/** How an administrative closure reads: an access given earlier is never called "not given". */
export const closureLabel = (closed?: { accessKept?: boolean } | null): string => (closed?.accessKept ? CLOSED_KEEPING_ACCESS_LABEL : CLOSED_WITHOUT_ACCESS_LABEL);

export function isAdministrativeClosure(
    view?: Partial<Pick<RequestFlowView, 'kind' | 'phase' | 'phaseLabel' | 'administrativeClosureReason'>> | null,
): boolean {
    if (!view || view.kind !== 'EFORM' || view.phase !== 'rejected') return false;
    return Boolean(view.administrativeClosureReason?.trim()) || view.phaseLabel === CLOSED_WITHOUT_ACCESS_LABEL;
}

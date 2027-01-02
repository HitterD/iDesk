import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { HardwareAsset } from '../../hardware-request/domain/entities/hardware-asset.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { assertSiteAccess, resolveSiteScope, type SiteActor } from '../../../shared/core/utils/site-scope.util';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { ACCESS_ISSUE_KEY, ACCESS_KEPT_KEY, GIVEN_END_KEY, openAccessIssue, type AccessIssue } from '../domain/access-issue';
import type { ApprovalRoute } from '../domain/approval-route';
import { repairRefusal } from '../domain/document-repair';
import { signedFormRefusal } from '../domain/signed-form-rights';
import { ICT_NOTE_KEY, ictNoteOf } from '../domain/ict-note';
import { SIGNED_END_KEY } from '../domain/signed-period';
import { isGrantRevision, wasFinalWhenMoved } from '../domain/grant-revision';
import { labelsOfFlow, type LabelSubject } from '../domain/approver-labels';
import { canCancelFlow } from '../domain/cancel-policy';
import { phaseLabelOf, phaseOf, phaseSinceOf, type FlowPhase } from '../domain/flow-phase';
import type { HardwareSource, RequestKind } from '../domain/request-kind';
import { isAssetTracked, mayHaveNoAssetCode } from '../domain/asset-tracking';
import { isVpn2027, needsNoSignedForm, type SignerPolicy, type SignerRuleVersion } from '../domain/signer-policy';
import { isDelegatedCreator } from '../domain/eform-delegation';
import { REQUEST_DOCUMENT_VIEWER_ROLES, REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { RequestDocumentRevision, type RequestDocumentRevisionKind, type SignedFormSourceInfo } from '../entities/request-document-revision.entity';
import { assertDraftReadable, RequestFlowReader, type FlowContext } from './request-flow-reader';
import { signedUploadView, type SignedUploadView } from './signed-upload-view';

export type ViewerRoleInFlow = 'REQUESTER' | 'APPROVER_CURRENT' | 'APPROVER' | 'ICT' | 'OBSERVER';

export interface FlowViewer extends SiteActor { userId: string }

export interface ItemView {
    id: string;
    name: string;
    quantity: number;
    note: string | null;
    recipient: string;
    /** Catalog entry the unit came from (null for a hand-written item) and its extra fields: what the item editor keeps. */
    catalogId: string | null;
    /** False for accessories and the like: no asset code is required when they are handed over. */
    assetTracked: boolean;
    /** True when the technician may report the unit as having no asset code (not a laptop, desktop, monitor or network unit). */
    codeWaivable: boolean;
    fields: Record<string, unknown>;
    deliveryStatus: string;
    procurementDecision: string | null;
    vendor: string | null;
    actualCost: string | null;
    invoiceNumber: string | null;
    invoiceDate: string | null;
}

export interface ScheduleView {
    id: string;
    slots: { start: string; end: string }[];
    /** Index into `slots` of the slot the requester chose; null while none is chosen. */
    chosen: number | null;
    technicianName: string | null;
    /** Only this technician may start the installation. */
    technicianId: string | null;
    status: InstallStatus;
    resched: number;
    /** IT's note written with the proposed slots. */
    note: string | null;
}

export interface RequestFlowView {
    kind: RequestKind;
    phase: FlowPhase;
    phaseLabel: string;
    administrativeClosureReason?: string;
    /** Ended without a new grant, but the access given earlier still stands. */
    accessKept?: boolean;
    phaseSince: string | null;
    installScheduledAt: string | null;
    installScheduleMissed?: boolean;
    route: ApprovalRoute | null;
    signerRuleVersion: SignerRuleVersion | null;
    signerPolicy: SignerPolicy | null;
    managerId: string | null;
    kadivId: string | null;
    approvals: { role: 'MANAGER' | 'KADIV' | 'GM'; label: string; name: string; jobTitle: string | null; signed: boolean; signedAt: string | null }[];
    gmId: string | null;
    hardwareSource: HardwareSource | null;
    returnedReason: string | null;
    rescheduleCount: number;
    documentVersion: number;
    revisions: { version: number; kind: RequestDocumentRevisionKind; label: string; actorName: string; createdAt: string; hasScan?: boolean; signedForm?: SignedFormSourceInfo; hasPdf?: boolean; correctionReason?: string }[];
    viewerRoleInFlow: ViewerRoleInFlow;
    canCancel: boolean;
    /** Staff who filed this request on the requester's behalf; omitted when the requester filed it. */
    createdBy?: { id: string; fullName: string };
    /** The access is given and the ticket is RESOLVED: until it closes by itself the requester can report an issue. */
    resolved?: { autoCloseAt: string | null };
    /** Who gave the access last, and when. */
    grantedBy?: { name: string; at: string };
    /** The requester reported the access does not work; IT has to fix it. */
    accessIssue?: AccessIssue;
    hardware?: {
        /** The hardware request's id: the scheduling and install endpoints are keyed by it. */
        requestId: string;
        requestNumber: string;
        division: string;
        justification: string;
        recipients: string[];
        items: ItemView[];
        schedule: ScheduleView | null;
        assets: { code: string; itemId: string }[];
        directHandover?: boolean;
    };
    eform?: {
        formType: string;
        approvalMode: 'PAPER_UPLOAD' | 'IN_APP';
        documentNumber: string;
        startDate: string;
        endDate: string | null;
        fields: Record<string, string>;
        /** What IT wrote to the requester when it gave the access. Only the requester and IT of the site get it. */
        ictNote?: string;
        answers: { department: string; division: string; jobTitle: string; screenshots: string[]; nasSelections: unknown[]; selectedNasServers: string[] };
        hasCredentials: boolean;
        requiresGm: boolean;
        /** False when nobody had to sign: no form to wait for, and the final document is the system form. */
        needsSignedForm: boolean;
        /** The viewer may bring in or replace the signed form now (from the computer or the chat). */
        canChangeSignedForm: boolean;
        /** The viewer is the requester of a draft ICT prepared: only they check, sign and submit it, also when they are ICT. */
        canSubmitDraft: boolean;
        /** The viewer may correct the final document now ("Perbaiki dokumen"). */
        canRepairDocument: boolean;
        /** Every version of the signed form, newest first, wherever it came from. */
        signedUploads: SignedUploadView[];
    };
}

const RECIPIENT_SEPARATOR = ', ';
const START_KEY = 'dariTanggal';
const END_KEY = 'sampaiTanggal';
const LABEL_SCHEDULE_WAITING = 'Menunggu pemohon pilih jadwal';
const LABEL_RESOLVED = 'Resolved';
const LABEL_INSTALLING = 'Instalasi berlangsung';
const NOT_ALLOWED = 'Tidak berhak membuka permintaan ini';

/** A schedule the requester and IT agreed on (or already worked on): the install phase, not the scheduling one. */
const AGREED_SCHEDULE: readonly InstallStatus[] = [InstallStatus.CONFIRMED, InstallStatus.IN_PROGRESS, InstallStatus.DONE];
/** Superseded or withdrawn: never the schedule the request is at. */
const DEAD_SCHEDULE: readonly InstallStatus[] = [InstallStatus.RESCHEDULED, InstallStatus.CANCELLED];
/** Once the request is back in INSTALLATION (the requester reported an issue) a schedule that is DONE is the earlier attempt, not the one at hand. */
const FINISHED_SCHEDULE = InstallStatus.DONE;
const AWAITING_PICK: readonly InstallStatus[] = [InstallStatus.PROPOSED, InstallStatus.PROPOSED_AWAITING_USER, InstallStatus.RESCHEDULE_REQUESTED];

const isoOrNull = (value: Date | string | null | undefined): string | null => (value ? new Date(value).toISOString() : null);
const isoDay = (value: Date | string | null): string | null => (value ? new Date(value).toISOString().slice(0, 10) : null);

/**
 * The read model the request ticket page renders: phase, route, revisions, hardware or e-form summary, and how the
 * viewer relates to the flow. It never carries signatures or credentials, only whether they exist.
 */
@Injectable()
export class RequestFlowQueryService {
    now = (): Date => new Date();

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
    ) {}

    async view(viewer: FlowViewer, ticketId: string): Promise<RequestFlowView> {
        const { ctx, revisions } = await this.reader.snapshot(async (snapshot) => {
            const loaded = await this.reader.load(ticketId, snapshot);
            return { ctx: loaded, revisions: await snapshot.find(RequestDocumentRevision, { where: { flowId: loaded.flow.id }, order: { version: 'ASC' } }) };
        });
        assertDraftReadable(viewer, ctx);
        const { manager } = this.dataSource;
        const schedule = ctx.hardware ? await this.currentSchedule(ctx.hardware.id, ctx.hardware.status === RequestStatus.INSTALLATION) : null;
        // scanPath is not selected by default (it names a private file): only whether a version has one is shown.
        const scanned = new Set((await manager.find(RequestDocumentRevision, { where: { flowId: ctx.flow.id, kind: 'IMP' }, select: ['version', 'scanPath'] }) ?? [])
            .filter((r) => r.scanPath).map((r) => r.version));
        const rawGmApproverId = ctx.kind === 'EFORM'
            ? (ctx.flow.gmId ?? ctx.eform?.gmApproverId ?? ctx.eform?.currentApproverId ?? null)
            : ctx.flow.gmId;
        const createdById = ctx.ticket.createdById && ctx.ticket.createdById !== ctx.requesterId ? ctx.ticket.createdById : null;
        const { names: people, inactive, titles } = await this.loadPeople([...revisions.map((r) => r.actorId), schedule?.technicianId, ctx.flow.managerId, ctx.flow.kadivId, rawGmApproverId, createdById]);

        const status = ctx.hardware?.status ?? ctx.eform!.status;
        const waitingOnGm = (ctx.kind === 'EFORM' && status === EFormStatus.PENDING_GM)
            || (ctx.kind === 'HARDWARE' && status === RequestStatus.UNDER_REVIEW && ctx.flow.route === 'MANAGER_GM' && ctx.signed.manager && !ctx.signed.gm);
        const gmMissingOrInactive = waitingOnGm
            && (ctx.phase === 'review' || !rawGmApproverId || inactive.has(rawGmApproverId));
        const gmApproverId = gmMissingOrInactive ? null : rawGmApproverId;
        const role = this.roleOf(viewer, ctx, gmApproverId);
        const hasOpenSchedule = Boolean(schedule && AGREED_SCHEDULE.includes(schedule.status));
        const phase = phaseOf(ctx.kind, status, {
            hasOpenSchedule,
            route: ctx.flow.route, signed: ctx.signed, returnedReason: ctx.flow.returnedReason, gmApproverId,
        });
        const scheduleView = schedule ? this.scheduleView(schedule, people) : null;
        const { flow } = ctx;
        const phaseSince = phaseSinceOf(phase, {
            ticketCreatedAt: ctx.ticket.createdAt,
            flowCreatedAt: flow.createdAt,
            reviewedAt: flow.reviewedAt,
            submittedAt: ctx.hardware?.submittedAt ?? ctx.eform?.submittedAt,
            managerApprovedAt: ctx.managerApprovedAt,
            approvedAt: ctx.hardware?.approvedAt,
            procuredAt: ctx.hardware?.procuredAt,
            gmApprovedAt: ctx.eform?.gmApprovedAt,
            installMarkedDoneAt: ctx.hardware?.installMarkedDoneAt,
            installStartedAt: schedule?.startedAt,
            completedAt: ctx.hardware?.completedAt,
            resolvedAt: ctx.eform?.resolvedAt,
            updatedAt: ctx.hardware?.updatedAt ?? ctx.eform?.updatedAt ?? flow.updatedAt,
        });
        const installScheduledAt = hasOpenSchedule && schedule?.scheduledStart
            ? new Date(schedule.scheduledStart).toISOString()
            : null;
        const scheduleDeadline = schedule?.scheduledEnd ?? schedule?.scheduledStart ?? null;
        const installScheduleMissed = Boolean(
            phase === 'install'
            && schedule?.status === InstallStatus.CONFIRMED
            && scheduleDeadline
            && new Date(scheduleDeadline).getTime() < this.now().getTime(),
        );
        const rawClosureReason = ctx.eform?.formData?.administrativeClosureReason;
        const administrativeClosure = ctx.eform?.status === EFormStatus.CANCELLED
            && typeof rawClosureReason === 'string'
            && Boolean(rawClosureReason.trim());
        const administrativeClosureReason = administrativeClosure ? rawClosureReason.trim() : undefined;
        const accessKept = ctx.eform?.status === EFormStatus.CANCELLED && Boolean(ctx.eform?.formData?.[ACCESS_KEPT_KEY]);
        const resolved = ctx.eform?.status === EFormStatus.CONFIRMED && ctx.ticket.status === TicketStatus.RESOLVED;
        const accessIssue = openAccessIssue(ctx.eform);
        const grant = ctx.eform ? [...revisions].reverse().find((r) => isGrantRevision(r.label)) : undefined;
        const movedFinal = ctx.eform?.status === EFormStatus.CONFIRMED && ctx.eform.formType !== EFormType.SYNOLOGY_NAS && wasFinalWhenMoved(revisions);
        return {
            kind: ctx.kind,
            phase,
            phaseLabel: resolved ? LABEL_RESOLVED : this.labelOf(phase, scheduleView, schedule, { kind: ctx.kind, formType: ctx.eform?.formType }, administrativeClosure, accessKept),
            ...(administrativeClosureReason ? { administrativeClosureReason } : {}),
            ...(accessKept ? { accessKept: true } : {}),
            phaseSince,
            installScheduledAt,
            ...(installScheduleMissed ? { installScheduleMissed: true } : {}),
            route: flow.route,
            signerRuleVersion: flow.signerRuleVersion ?? null,
            signerPolicy: flow.signerPolicy ?? null,
            managerId: flow.managerId,
            kadivId: flow.kadivId ?? null,
            approvals: this.approvals(ctx, people, titles, gmApproverId),
            gmId: gmApproverId,
            hardwareSource: flow.hardwareSource,
            returnedReason: flow.returnedReason,
            rescheduleCount: flow.rescheduleCount,
            documentVersion: flow.documentVersion,
            revisions: revisions.map((r) => ({
                version: r.version, kind: movedFinal && r.version === 1 ? 'FIN' as const : r.kind, label: r.label, actorName: (r.actorId && people.get(r.actorId)) || '', createdAt: r.createdAt.toISOString(),
                ...(scanned.has(r.version) ? { hasScan: true } : {}),
                ...(r.signedFormSource ? { signedForm: r.signedFormSource } : {}),
                ...(r.finalPdfName ? { hasPdf: true } : {}),
                ...(r.correctionReason ? { correctionReason: r.correctionReason } : {}),
            })),
            viewerRoleInFlow: role,
            canCancel: canCancelFlow({ kind: ctx.kind, status, role })
                || (status === EFormStatus.DRAFT && isDelegatedCreator(viewer, ctx.ticket.createdById)),
            ...(createdById ? { createdBy: { id: createdById, fullName: people.get(createdById) ?? '' } } : {}),
            ...(resolved ? { resolved: { autoCloseAt: isoOrNull(ctx.ticket.resolutionDeadlineAt) } } : {}),
            ...(grant ? { grantedBy: { name: (grant.actorId && people.get(grant.actorId)) || '', at: grant.createdAt.toISOString() } } : {}),
            ...(accessIssue ? { accessIssue } : {}),
            ...(ctx.hardware ? { hardware: await this.hardwareView(ctx, scheduleView, role === 'ICT') } : { eform: await this.eformView(ctx, viewer, role) }),
        };
    }

    /** Priority when several apply: ICT (with site access) > current approver > approver > requester > observer. Refuses everyone else. */
    private roleOf(viewer: FlowViewer, ctx: FlowContext, activeGmId: string | null): ViewerRoleInFlow {
        const { userId } = viewer;
        const isProcessor = REQUEST_PROCESSOR_ROLES.includes(viewer.role);
        if (isProcessor && this.canProcessSite(viewer, ctx.ticket.siteId)) {
            return 'ICT';
        }
        if (userId === ctx.flow.managerId || (Boolean(ctx.flow.kadivId) && userId === ctx.flow.kadivId) || (activeGmId !== null && userId === activeGmId)) {
            return userId === ctx.approverId ? 'APPROVER_CURRENT' : 'APPROVER';
        }
        if (userId === ctx.requesterId) return 'REQUESTER';
        if (ctx.kind === 'EFORM' && isDelegatedCreator(viewer, ctx.ticket.createdById)) return 'OBSERVER';
        if (isProcessor) {
            assertSiteAccess(viewer, ctx.ticket.siteId);
        }
        if (!REQUEST_DOCUMENT_VIEWER_ROLES.includes(viewer.role) || viewer.role === UserRole.USER) throw new ForbiddenException(NOT_ALLOWED);
        assertSiteAccess(viewer, ctx.ticket.siteId);
        return 'OBSERVER';
    }

    private canProcessSite(viewer: FlowViewer, siteId: string | null | undefined): boolean {
        const scope = resolveSiteScope(viewer);
        return scope.mode === 'all' || (scope.mode === 'site' && scope.siteId === siteId);
    }

    private approvals(ctx: FlowContext, people: Map<string, string>, titles: Map<string, string>, activeGmId: string | null): RequestFlowView['approvals'] {
        const { route, managerId, kadivId } = ctx.flow;
        const gmId = activeGmId ?? (ctx.signed.gm ? ctx.flow.gmId : null);
        const allLabels = labelsOfFlow(ctx);
        const labels = allLabels.step;
        const rows: RequestFlowView['approvals'] = [];
        // A signer typed by hand has no account (no id): the name saved on the flow stands in for it.
        const managerName = managerId ? people.get(managerId) ?? '' : ctx.flow.managerName ?? '';
        const kadivName = kadivId ? people.get(kadivId) ?? ctx.flow.kadivName ?? '' : ctx.flow.kadivName ?? '';
        const gmName = gmId ? people.get(gmId) ?? '' : (!ctx.flow.gmId ? ctx.flow.gmName ?? '' : '');
        // The title saved with the flow wins (it is what the printed form says); an older ticket falls back to the account's current title.
        const managerTitle = ctx.flow.managerJobTitle?.trim() || (managerId ? titles.get(managerId) : undefined) || null;
        const kadivTitle = ctx.flow.kadivJobTitle?.trim() || (kadivId ? titles.get(kadivId) : undefined) || null;
        const gmTitle = ctx.flow.gmJobTitle?.trim() || (gmId ? titles.get(gmId) : undefined) || null;
        if ((managerId || managerName) && route && route !== 'NONE') rows.push({ role: 'MANAGER', label: labels.MANAGER, name: managerName, jobTitle: managerTitle, signed: ctx.signed.manager, signedAt: ctx.managerApprovedAt?.toISOString() ?? null });
        if ((kadivId || kadivName) && isVpn2027(ctx.flow)) rows.push({ role: 'KADIV', label: allLabels.kadiv ?? 'Kadiv', name: kadivName, jobTitle: kadivTitle, signed: Boolean(ctx.signed.kadiv), signedAt: null });
        if ((gmId || gmName) && route === 'MANAGER_GM') rows.push({ role: 'GM', label: labels.GM, name: gmName, jobTitle: gmTitle, signed: ctx.signed.gm, signedAt: (ctx.gmApprovedAt ?? ctx.eform?.gmApprovedAt)?.toISOString() ?? null });
        return rows;
    }

    private labelOf(
        phase: FlowPhase,
        schedule: ScheduleView | null,
        row: InstallationSchedule | null,
        subject: LabelSubject,
        administrativeClosure = false,
        accessKept = false,
    ): string {
        if (phase === 'schedule' && schedule && schedule.chosen === null) return LABEL_SCHEDULE_WAITING;
        if (phase === 'install' && row?.status === InstallStatus.IN_PROGRESS) return LABEL_INSTALLING;
        return phaseLabelOf(phase, subject, administrativeClosure, accessKept);
    }

    /** The newest schedule that still stands; superseded and cancelled ones are history. */
    private async currentSchedule(requestId: string, requestInstalling: boolean): Promise<InstallationSchedule | null> {
        const rows = await this.dataSource.manager.find(InstallationSchedule, { where: { requestId }, order: { createdAt: 'DESC' } });
        return rows.find((row) => !DEAD_SCHEDULE.includes(row.status) && !(row.status === FINISHED_SCHEDULE && requestInstalling)) ?? null;
    }

    private scheduleView(row: InstallationSchedule, people: Map<string, string>): ScheduleView {
        const slots = row.proposedSlots ?? [];
        const start = row.scheduledStart ? new Date(row.scheduledStart).getTime() : null;
        // While the requester (or IT) still has to pick, the row's start is only a placeholder, not a choice.
        const picked = !AWAITING_PICK.includes(row.status);
        const index = start === null || !picked ? -1 : slots.findIndex((slot) => new Date(slot.start).getTime() === start);
        // A schedule IT set directly (no proposed slots) is its own single slot.
        const direct = picked && start !== null && row.scheduledEnd && slots.length === 0;
        return {
            id: row.id,
            slots: direct ? [{ start: new Date(row.scheduledStart!).toISOString(), end: new Date(row.scheduledEnd!).toISOString() }] : slots,
            chosen: direct ? 0 : index >= 0 ? index : null,
            technicianName: people.get(row.technicianId) ?? null,
            technicianId: row.technicianId ?? null,
            status: row.status,
            resched: row.rescheduleCount,
            note: row.note ?? null,
        };
    }

    private async loadPeople(ids: (string | null | undefined)[]): Promise<{ names: Map<string, string>; inactive: Set<string>; titles: Map<string, string> }> {
        const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
        if (wanted.length === 0) return { names: new Map(), inactive: new Set(), titles: new Map() };
        const users = await this.dataSource.manager.find(User, { where: { id: In(wanted) }, select: ['id', 'fullName', 'isActive', 'jobTitle'] });
        const names = new Map<string, string>();
        const titles = new Map<string, string>();
        const inactive = new Set<string>();
        for (const u of users) {
            names.set(u.id, u.fullName);
            if (u.jobTitle?.trim()) titles.set(u.id, u.jobTitle.trim());
            if (u.isActive === false) inactive.add(u.id);
        }
        return { names, inactive, titles };
    }

    private async names(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
        return (await this.loadPeople(ids)).names;
    }

    private async hardwareView(ctx: FlowContext, schedule: ScheduleView | null, showCosts: boolean): Promise<NonNullable<RequestFlowView['hardware']>> {
        const hardware = ctx.hardware!;
        const items = hardware.items ?? [];
        const assets = items.length
            ? await this.dataSource.manager.find(HardwareAsset, { where: { itemId: In(items.map((i) => i.id)) }, select: ['id', 'barcode', 'itemId'] })
            : [];
        const directHandover = Boolean(
            ctx.flow.hardwareSource === 'IT_STOCK'
            && schedule === null
            && [RequestStatus.AWAITING_USER_CONFIRMATION, RequestStatus.COMPLETED, RequestStatus.CLOSED].includes(hardware.status),
        );
        return {
            requestId: hardware.id,
            requestNumber: hardware.requestNumber,
            division: hardware.division ?? '',
            justification: hardware.justification ?? '',
            recipients: (hardware.recipientName ?? '').split(RECIPIENT_SEPARATOR).filter(Boolean),
            items: items.map((item) => ({
                id: item.id,
                name: item.categorySnapshot.name,
                quantity: item.quantity,
                note: item.notes,
                recipient: item.recipientName ?? String(item.categorySnapshot.customFields?.recipientName ?? ''),
                catalogId: item.catalogId ?? null,
                assetTracked: isAssetTracked(item.categorySnapshot.category),
                codeWaivable: mayHaveNoAssetCode(item.categorySnapshot.category),
                fields: fieldsOf(item.categorySnapshot.customFields),
                deliveryStatus: item.deliveryStatus,
                procurementDecision: item.procurementDecision,
                // Vendor, cost and invoice are IT's until Task 6 decides who else sees them.
                vendor: showCosts ? item.vendor : null,
                actualCost: showCosts ? item.actualCost : null,
                invoiceNumber: showCosts ? item.invoiceNumber : null,
                invoiceDate: showCosts ? isoDay(item.invoiceDate) : null,
            })),
            schedule,
            assets: assets.map((a) => ({ code: a.barcode, itemId: a.itemId })),
            ...(directHandover ? { directHandover: true } : {}),
        };
    }

    private async eformView(ctx: FlowContext, viewer: FlowViewer, role: ViewerRoleInFlow): Promise<NonNullable<RequestFlowView['eform']>> {
        const eform = ctx.eform!;
        const { [START_KEY]: start, [END_KEY]: end, administrativeClosureReason: _closureReason, [SIGNED_END_KEY]: _signedEnd, [ACCESS_KEPT_KEY]: kept, [GIVEN_END_KEY]: givenEnd, [ACCESS_ISSUE_KEY]: _issue, [ICT_NOTE_KEY]: _note, ...rest } = (eform.formData ?? {}) as Record<string, unknown>;
        const fields: Record<string, string> = {};
        const extras: Record<string, unknown> = { ...rest, requestedWebsites: eform.requestedWebsites, networkPurpose: eform.networkPurpose };
        for (const [key, value] of Object.entries(extras)) {
            if (typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean') fields[key] = String(value);
        }
        const ictNote = role === 'ICT' || viewer.userId === ctx.requesterId ? ictNoteOf(eform) : '';
        const credentials = await this.dataSource.manager.count(EFormCredential, { where: { eformRequestId: eform.id } });
        const allUploads = await this.dataSource.manager.find(EFormSignedUpload, {
            where: { eformRequestId: eform.id },
            order: { version: 'DESC' },
        });
        // A discarded file may be someone else's form: only IT of the site gets to know about it.
        const uploads = role === 'ICT' ? allUploads : allUploads.filter((u) => u.status !== 'DISCARDED');
        const uploadPeople = await this.names(uploads.flatMap((u) => [u.uploadedById, u.reviewedById]));
        return {
            formType: eform.formType,
            approvalMode: eform.approvalMode ?? 'IN_APP',
            documentNumber: eform.documentNumber ?? '',
            startDate: typeof start === 'string' ? start : '',
            // Closed while an earlier access stays: its own end, not the one that was asked for and never signed.
            endDate: dayOrNull(kept ? givenEnd : end),
            fields,
            ...(ictNote ? { ictNote } : {}),
            answers: {
                department: eform.requesterDepartment ?? '',
                division: typeof rest.divisi === 'string' ? rest.divisi : '',
                jobTitle: eform.requesterJobTitle ?? '',
                screenshots: stringList(rest.screenshots),
                nasSelections: Array.isArray(rest.nasSelections) ? rest.nasSelections : [],
                selectedNasServers: stringList(rest.selectedNasServers),
            },
            hasCredentials: credentials > 0,
            requiresGm: ctx.flow.route ? ctx.flow.route === 'MANAGER_GM' : eform.requiresGm,
            needsSignedForm: eform.approvalMode === 'PAPER_UPLOAD' && !needsNoSignedForm(ctx.flow),
            canChangeSignedForm: !signedFormRefusal(eform, {
                isRequester: viewer.userId === ctx.requesterId,
                isIct: role === 'ICT',
                isDelegatedCreator: isDelegatedCreator(viewer, ctx.ticket.createdById),
            }),
            canSubmitDraft: eform.status === EFormStatus.DRAFT && viewer.userId === ctx.requesterId,
            canRepairDocument: !repairRefusal(eform, role === 'ICT', localDateKey(this.now(), DEFAULT_TIMEZONE)),
            signedUploads: uploads.map((u) => signedUploadView(u, uploadPeople, ctx.requesterName, ctx.requesterId)),
        };
    }
}


/** The item's own fields: the recipient is stored beside them for older readers and is not a field. */
function fieldsOf(customFields: Record<string, unknown> | undefined): Record<string, unknown> {
    const { recipientName: _recipient, ...rest } = customFields ?? {};
    return rest;
}

const dayOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

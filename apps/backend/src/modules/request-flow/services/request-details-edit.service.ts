import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { validateVpn2027ApproverText } from '../../eform-request/eform-approver-text-fit';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { givenEndOf, signedPeriodMarks } from '../domain/signed-period';
import { ACCESS_ISSUE_KEY, GIVEN_END_KEY, openAccessIssue } from '../domain/access-issue';
import { ictNoteMark, ictNoteOf } from '../domain/ict-note';
import { periodError } from '../domain/eform-period';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { isVpn2027, needsNoSignedForm } from '../domain/signer-policy';
import type { EditEformDetailsDto, EditHardwareDetailsDto } from '../dto/edit-details.dto';
import { resetApprovalsWith, returnToRequesterWith, signedSteps, type ApprovalReset } from './request-approval-reset';
import { signedFormVoidNote, voidSignedFormWith } from './signed-form-void';
import { RequestDocumentService } from './request-document.service';
import { notifyAfterEdit, resetNote } from './request-edit-notes';
import { diffLines } from './request-edit-diff';
import { EDIT_LABEL } from '../domain/grant-revision';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { RequestItemsService } from './request-items.service';

const RECIPIENT_SEPARATOR = ', ';
/** E-form states an edit is allowed in: until IT reports the access as given (owner decision 22-C). */
const EFORM_EDITABLE: readonly EFormStatus[] = [EFormStatus.DRAFT, EFormStatus.AWAITING_SIGNED_UPLOAD, EFormStatus.PENDING_REVIEW, EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM, EFormStatus.PENDING_ICT];
const MESSAGES = {
    badTicketId: 'ID tiket tidak valid',
    denied: 'Hanya pemohon atau tim IT yang dapat mengubah permintaan ini',
    wrongKind: 'Jenis permintaan tidak sesuai',
    eformLocked: 'Pengajuan ini sudah diproses sampai tahap akhir dan tidak bisa diubah lagi',
    noChange: 'Tidak ada isian yang berubah',
} as const;
const SIGN_AGAIN_NOTE = 'Tanda tangan pemohon tidak berlaku lagi; pemohon memeriksa, menandatangani, dan mengirim ulang.';

export interface EditResult { version: number; approvalsReset: boolean; signedFormVoided?: boolean; requesterMustSign?: boolean }
interface EditOutcome { ctx: FlowContext; version: number; reset: ApprovalReset; changes: string[]; voidedForm: number | null; signAgain: boolean; publish: () => Promise<void> }
/** What an edit changed: the history lines, and (e-form) the signed form's version when it no longer matches. */
interface EditChanges { lines: string[]; voidedForm?: number | null; /** The requester signed in the app and has to sign the new answers. */ signAgain?: boolean }

/**
 * Edit after filing (owner decision 22-C): the requester and IT change every answer of a request until its final
 * step. A signed request gets a new document revision, every approver signature becomes void and approval starts
 * again at the first step of the route; bought goods keep their purchase. Each edit is written to the ticket's
 * history (before / after) and the approvers concerned are told.
 */
@Injectable()
export class RequestDetailsEditService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly stepper: RequestFlowStepper,
        private readonly documents: RequestDocumentService,
        private readonly notifier: RequestFlowNotifier,
        private readonly items: RequestItemsService,
        private readonly audit: AuditService,
    ) {}

    async editHardware(actor: FlowActor, ticketId: string, dto: EditHardwareDetailsDto): Promise<EditResult> {
        const outcome = await this.run(actor, ticketId, async (manager, ctx) => {
            if (!ctx.hardware) throw new ConflictException(MESSAGES.wrongKind);
            await this.items.assertEditable(manager, ctx);
            const hw = ctx.hardware;
            const recipients = dto.recipients.join(RECIPIENT_SEPARATOR);
            const changes = diffLines([
                ['Judul', ctx.ticket.title, dto.title],
                ['Keperluan', hw.justification, dto.justification],
                ['Divisi', hw.division, dto.division],
                ['Penerima', hw.recipientName, recipients],
            ]);
            await manager.update(HardwareRequest, { id: hw.id }, { justification: dto.justification, division: dto.division, recipientName: recipients });
            await manager.update(Ticket, { id: ctx.ticket.id }, { title: dto.title, description: dto.justification });
            const items = await this.items.applyWith(manager, ctx, actor.userId, dto.items, dto.reason);
            if (items.before !== items.after) changes.push(`Barang: ${items.before} → ${items.after}`);
            return { lines: changes };
        }, dto.reason);
        return { version: outcome.version, approvalsReset: outcome.reset.voided.length > 0 };
    }

    async editEform(actor: FlowActor, ticketId: string, dto: EditEformDetailsDto): Promise<EditResult> {
        const outcome = await this.run(actor, ticketId, async (manager, ctx) => {
            if (!ctx.eform) throw new ConflictException(MESSAGES.wrongKind);
            const eform = ctx.eform;
            if (!EFORM_EDITABLE.includes(eform.status)) throw new ConflictException(MESSAGES.eformLocked);
            const invalid = periodError(eform.formType, dto.startDate, dto.endDate);
            if (invalid) throw new BadRequestException(invalid);
            if (isVpn2027(ctx.flow)) {
                const lengthErr = validateVpn2027ApproverText('Kadep', ctx.flow.managerName, ctx.flow.managerJobTitle)
                    ?? validateVpn2027ApproverText('Kadiv', ctx.flow.kadivName, ctx.flow.kadivJobTitle)
                    ?? validateVpn2027ApproverText('GM', ctx.flow.gmName, ctx.flow.gmJobTitle);
                if (lengthErr) throw new BadRequestException(lengthErr);
            }
            const { reason: _reason, startDate, endDate, formData, ...rest } = dto;
            const division = rest.requesterDivision !== undefined ? String(rest.requesterDivision ?? '').trim() : String(eform.formData?.divisi ?? '');
            const nextData = {
                ...editableAnswers(formData),
                ...(rest.synologyAccountStatus ? { synologyAccountStatus: rest.synologyAccountStatus } : {}),
                ...(rest.synologyAccountName?.trim() ? { synologyAccountName: rest.synologyAccountName.trim() } : {}),
                ...(rest.selectedNasServers?.length ? { selectedNasServers: rest.selectedNasServers } : {}),
                dariTanggal: startDate,
                sampaiTanggal: endDate ?? '',
                ...(division ? { divisi: division } : {}),
            };
            const before = storedAnswers(eform.formData ?? {});
            const period = diffLines(formDataPairs(before, nextData, PERIOD_KEYS));
            const purpose = diffLines(formDataPairs(before, nextData, PURPOSE_KEYS));
            const access = diffLines([
                ...formDataPairs(before, nextData, accessKeysOf(before, nextData)),
                ['Website', eform.requestedWebsites, rest.requestedWebsites ?? eform.requestedWebsites],
                ['Keperluan jaringan', eform.networkPurpose, rest.networkPurpose ?? eform.networkPurpose],
            ]);
            const pictures = diffLines(formDataPairs(before, nextData, ATTACHMENT_KEYS));
            const others = diffLines([
                ['Departemen', eform.requesterDepartment, rest.requesterDepartment ?? eform.requesterDepartment],
                ['Divisi', eform.formData?.divisi, division],
                ['Jabatan', eform.requesterJobTitle, rest.requesterJobTitle ?? eform.requesterJobTitle],
            ]);
            // Owner decision Q13: the paper was signed for this access, period and purpose; when one changes it is void.
            const changedParts = [access.length && 'Jenis akses', period.length && 'Periode akses', purpose.length && 'Alasan'].filter((part): part is string => Boolean(part));
            // A Synology NAS request is signed in the app, and its folders may be asked for by screenshot only.
            const signedInApp = eform.formType === EFormType.SYNOLOGY_NAS && eform.approvalMode !== 'PAPER_UPLOAD';
            const signAgain = signedInApp && eform.status !== EFormStatus.DRAFT && (changedParts.length > 0 || pictures.length > 0);
            const isDraft = signAgain || eform.status === EFormStatus.DRAFT;
            const voidedForm = eform.status !== EFormStatus.DRAFT && changedParts.length ? await voidSignedFormWith(manager, eform, actor.userId, changedParts) : null;
            // What the requester reported stays with the request until IT gives the access again, whatever is edited meanwhile.
            const issue = openAccessIssue(eform);
            // An access given earlier keeps running to its own end date, whatever period is asked for now.
            const givenEnd = givenEndOf(eform);
            // The paper in use stays the one signed for its own end date, whatever date IT gave since.
            const paperStays = changedParts.length === 0 && signedSteps(ctx).length === 0;
            await manager.update(EFormRequest, { id: eform.id }, {
                // Nobody had to sign: the uploaded form no longer counts, but ICT can go on without a new one.
                ...(voidedForm === null || needsNoSignedForm(ctx.flow) ? {} : { status: EFormStatus.AWAITING_SIGNED_UPLOAD, signedUploadReminderSentAt: null }),
                formData: { ...nextData, ...(paperStays ? signedPeriodMarks(eform) : {}), ...(issue ? { [ACCESS_ISSUE_KEY]: issue } : {}), ...ictNoteMark(ictNoteOf(eform)), ...(givenEnd === null ? {} : { [GIVEN_END_KEY]: givenEnd }) } as never,
                ...(rest.requestedWebsites !== undefined ? { requestedWebsites: rest.requestedWebsites } : {}),
                ...(rest.networkPurpose !== undefined ? { networkPurpose: rest.networkPurpose } : {}),
                ...(rest.requesterDepartment !== undefined ? { requesterDepartment: rest.requesterDepartment } : {}),
                ...(rest.requesterJobTitle !== undefined ? { requesterJobTitle: rest.requesterJobTitle } : {}),
            });
            const reason = String(formData.alasan ?? '').trim();
            // The ticket is read by more people than a draft: it gets the reason once the requester submits.
            if (isDraft) await manager.update(Ticket, { id: ctx.ticket.id }, { description: ctx.ticket.title });
            else if (reason) await manager.update(Ticket, { id: ctx.ticket.id }, { description: reason });
            if (signAgain) await returnToRequesterWith(manager, ctx, actor.userId);
            return { lines: [...access, ...period, ...purpose, ...pictures, ...others], voidedForm, signAgain };
        }, dto.reason);
        return { version: outcome.version, approvalsReset: outcome.reset.voided.length > 0, signedFormVoided: outcome.voidedForm !== null, ...(outcome.signAgain ? { requesterMustSign: true } : {}) };
    }

    private async run(
        actor: FlowActor, ticketId: string, apply: (manager: EntityManager, ctx: FlowContext) => Promise<EditChanges>, reason: string,
    ): Promise<EditOutcome> {
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const outcome = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            this.assertMayEdit(actor, ctx);
            const { lines: changes, voidedForm = null, signAgain = false } = await apply(manager, ctx);
            if (changes.length === 0) throw new BadRequestException(MESSAGES.noChange);
            const reset = await resetApprovalsWith(manager, ctx, actor.userId, this.stepper, signAgain);
            const label = `${EDIT_LABEL} ${actor.fullName}${reset.voided.length ? ' · persetujuan diulang' : ''}${signAgain ? ' · menunggu TTD ulang pemohon' : ''}`;
            const version = await this.documents.bump(ctx.flow.id, 'GEN', label, actor.userId, manager);
            const text = [`${actor.fullName} mengubah isian permintaan (dokumen v${version})`, ...changes, resetNote(ctx, reset), signAgain ? SIGN_AGAIN_NOTE : '', signedFormVoidNote(voidedForm, needsNoSignedForm(ctx.flow))].filter(Boolean).join('\n');
            const publish = await this.stepper.tellWithin(manager, ctx, { actorId: actor.userId, phase: 'REVIEWED', text, reason });
            return { ctx, version, reset, changes, voidedForm, signAgain, publish };
        });
        await this.afterEdit(actor, reason, outcome);
        return outcome;
    }

    /** The requester, or IT of the request's site. */
    private assertMayEdit(actor: FlowActor, ctx: FlowContext): void {
        if (actor.userId === ctx.requesterId) return;
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.denied);
        assertSiteAccess(actor, ctx.ticket.siteId);
    }

    private async afterEdit(actor: FlowActor, reason: string, outcome: EditOutcome): Promise<void> {
        const { ctx, reset, changes, version, voidedForm } = outcome;
        ctx.flow.documentVersion = version;
        await outcome.publish();
        await notifyAfterEdit(this.notifier, ctx, actor, reason, reset);
        if (outcome.signAgain && actor.userId !== ctx.requesterId) await this.notifier.tellDraftNeedsSignature(ctx, actor.fullName, reason);
        else if (outcome.signAgain) this.notifier.refreshActionItems(ctx);
        if (voidedForm !== null && !needsNoSignedForm(ctx.flow) && actor.userId !== ctx.requesterId) {
            await this.notifier.tellRequester(ctx, 'Upload ulang form ber-TTD', `${ctx.ticket.ticketNumber}: ${actor.fullName} mengubah isian. Cetak dan upload form yang baru. ${reason}`);
        }
        this.audit.logAsync({
            userId: actor.userId, action: AuditAction.REQUEST_EDITED, entityType: ctx.hardware ? 'HardwareRequest' : 'EFormRequest',
            entityId: (ctx.hardware ?? ctx.eform)!.id, description: `Edited request after filing (v${version})`,
            newValue: { ticketId: ctx.ticket.id, version, changes, approvalsVoided: reset.voided, signedFormVoided: voidedForm, requesterMustSign: outcome.signAgain },
        });
    }
}

const PERIOD_KEYS = ['dariTanggal', 'sampaiTanggal'];
const PURPOSE_KEYS = ['alasan'];
/** Supporting pictures: not printed on the form, so changing them does not touch the signatures. */
const ATTACHMENT_KEYS = ['screenshots'];
const ACCOUNT_KEYS = ['synologyAccountStatus', 'synologyAccountName', 'selectedNasServers'];

/** The answers as filed, without what IT or the flow added to `formData` later (notes, an open report, …). */
function storedAnswers(form: Record<string, unknown>): Record<string, unknown> {
    const kept = [...PERIOD_KEYS, ...ACCOUNT_KEYS].filter((key) => form[key] !== undefined);
    return { ...editableAnswers(form), ...Object.fromEntries(kept.map((key) => [key, form[key]])) };
}

/** Every other answer describes the access itself (`divisi` is shown under its own label). */
function accessKeysOf(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
    const elsewhere = [...PERIOD_KEYS, ...PURPOSE_KEYS, ...ATTACHMENT_KEYS, 'divisi'];
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !elsewhere.includes(key));
}

/** Before/after pairs for the answers of an e-form (only keys whose value changed are shown by `diffLines`). */
function formDataPairs(before: Record<string, unknown>, after: Record<string, unknown>, keys: readonly string[]): Array<[string, unknown, unknown]> {
    return keys.map((key) => [key, before[key], after[key]]);
}

/** Only the form's answer keys can enter the request or the edit history; never arbitrary credentials or metadata. */
function editableAnswers(form: Record<string, unknown>): Record<string, unknown> {
    const textKeys = ['alasan', 'kebutuhanAkses', 'hostname', 'accessLevel', 'flashdiskInfo', 'proposedEmail', 'emailDomain', 'emailAddress', 'accountType', 'folderPath'];
    const text = Object.fromEntries(textKeys.filter((key) => typeof form[key] === 'string').map((key) => [key, String(form[key]).slice(0, 2000)]));
    const screenshots = Array.isArray(form.screenshots) ? form.screenshots.filter((v) => typeof v === 'string' && v.startsWith('/uploads/') && !v.includes('..')).slice(0, 20) : [];
    const folders = Array.isArray(form.nasSelections) ? form.nasSelections.slice(0, 50).filter((v) => v && typeof v === 'object').map((v) =>
        Object.fromEntries(['nasId', 'nasName', 'folderPath', 'accessLevel'].filter((key) => typeof v[key] === 'string').map((key) => [key, v[key].slice(0, 500)])),
    ) : [];
    return { ...text, ...(screenshots.length ? { screenshots } : {}), ...(folders.length ? { nasSelections: folders } : {}) };
}

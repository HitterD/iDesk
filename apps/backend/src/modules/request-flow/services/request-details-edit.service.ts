import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { EFormRequest, EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { periodError } from '../domain/eform-period';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import type { EditEformDetailsDto, EditHardwareDetailsDto } from '../dto/edit-details.dto';
import { resetApprovalsWith, type ApprovalReset } from './request-approval-reset';
import { RequestDocumentService } from './request-document.service';
import { notifyAfterEdit, resetNote } from './request-edit-notes';
import { diffLines } from './request-edit-diff';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { RequestItemsService } from './request-items.service';

const RECIPIENT_SEPARATOR = ', ';
/** E-form states an edit is allowed in: until IT reports the access as given (owner decision 22-C). */
const EFORM_EDITABLE: readonly EFormStatus[] = [EFormStatus.AWAITING_SIGNED_UPLOAD, EFormStatus.PENDING_REVIEW, EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM, EFormStatus.PENDING_ICT];
const MESSAGES = {
    badTicketId: 'ID tiket tidak valid',
    denied: 'Hanya pemohon atau tim IT yang dapat mengubah permintaan ini',
    wrongKind: 'Jenis permintaan tidak sesuai',
    eformLocked: 'Pengajuan ini sudah diproses sampai tahap akhir dan tidak bisa diubah lagi',
    noChange: 'Tidak ada isian yang berubah',
} as const;

export interface EditResult { version: number; approvalsReset: boolean }
interface EditOutcome { ctx: FlowContext; version: number; reset: ApprovalReset; changes: string[]; publish: () => Promise<void> }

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
            return changes;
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
            const changes = diffLines([
                ...formDataPairs(eform.formData ?? {}, nextData),
                ['Departemen', eform.requesterDepartment, rest.requesterDepartment ?? eform.requesterDepartment],
                ['Divisi', eform.formData?.divisi, division],
                ['Jabatan', eform.requesterJobTitle, rest.requesterJobTitle ?? eform.requesterJobTitle],
                ['Website', eform.requestedWebsites, rest.requestedWebsites ?? eform.requestedWebsites],
                ['Keperluan jaringan', eform.networkPurpose, rest.networkPurpose ?? eform.networkPurpose],
            ]);
            await manager.update(EFormRequest, { id: eform.id }, {
                formData: nextData as never,
                ...(rest.requestedWebsites !== undefined ? { requestedWebsites: rest.requestedWebsites } : {}),
                ...(rest.networkPurpose !== undefined ? { networkPurpose: rest.networkPurpose } : {}),
                ...(rest.requesterDepartment !== undefined ? { requesterDepartment: rest.requesterDepartment } : {}),
                ...(rest.requesterJobTitle !== undefined ? { requesterJobTitle: rest.requesterJobTitle } : {}),
            });
            const reason = String(formData.alasan ?? '').trim();
            if (reason) await manager.update(Ticket, { id: ctx.ticket.id }, { description: reason });
            return changes;
        }, dto.reason);
        return { version: outcome.version, approvalsReset: outcome.reset.voided.length > 0 };
    }

    private async run(
        actor: FlowActor, ticketId: string, apply: (manager: EntityManager, ctx: FlowContext) => Promise<string[]>, reason: string,
    ): Promise<EditOutcome> {
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const outcome = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            this.assertMayEdit(actor, ctx);
            const changes = await apply(manager, ctx);
            if (changes.length === 0) throw new BadRequestException(MESSAGES.noChange);
            const reset = await resetApprovalsWith(manager, ctx, actor.userId, this.stepper);
            const label = `Isian diubah oleh ${actor.fullName}${reset.voided.length ? ' · persetujuan diulang' : ''}`;
            const version = await this.documents.bump(ctx.flow.id, 'GEN', label, actor.userId, manager);
            const text = [`${actor.fullName} mengubah isian permintaan (dokumen v${version})`, ...changes, resetNote(ctx, reset)].filter(Boolean).join('\n');
            const publish = await this.stepper.tellWithin(manager, ctx, { actorId: actor.userId, phase: 'REVIEWED', text, reason });
            return { ctx, version, reset, changes, publish };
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
        const { ctx, reset, changes, version } = outcome;
        ctx.flow.documentVersion = version;
        await outcome.publish();
        await notifyAfterEdit(this.notifier, ctx, actor, reason, reset);
        this.audit.logAsync({
            userId: actor.userId, action: AuditAction.REQUEST_EDITED, entityType: ctx.hardware ? 'HardwareRequest' : 'EFormRequest',
            entityId: (ctx.hardware ?? ctx.eform)!.id, description: `Edited request after filing (v${version})`,
            newValue: { ticketId: ctx.ticket.id, version, changes, approvalsVoided: reset.voided },
        });
    }
}

/** Before/after pairs for the answers of an e-form (only keys whose value changed are shown by `diffLines`). */
function formDataPairs(before: Record<string, unknown>, after: Record<string, unknown>): Array<[string, unknown, unknown]> {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    keys.delete('divisi'); // shown under its own label
    return [...keys].map((key) => [key, before[key], after[key]]);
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

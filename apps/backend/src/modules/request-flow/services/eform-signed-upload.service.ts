import {
    BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { basename, extname, join } from 'path';
import { isUUID } from 'class-validator';
import { DataSource, Not, Repository } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { validateVpn2027ApproverText } from '../../eform-request/eform-approver-text-fit';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import type { ApproverSnapshot, ApproverSnapshots } from '../../eform-request/eform-approver-pdf';
import { eformDocumentFileName } from '../../eform-request/eform-document-file-name';
import type { ApproverPickDto } from '../dto/approver-pick.dto';
import { KADIV_VPN_ONLY_MESSAGE } from './approver-pick.resolver';
import { CHAT_FILE_MESSAGES, copyChatAttachment, loadChatAttachment, type ChatAttachment } from './chat-attachment.helper';
import { GM_APPROVAL_UPLOAD_DIR } from '../../eform-request/eform-document.service';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload, type SignedUploadFileMeta } from '../../eform-request/entities/eform-signed-upload.entity';
import { stampDocumentNumber } from '../../eform-request/signed-form-number-stamp';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { UserSignatureService } from '../../users/user-signature.service';
import { assertSiteAccess, resolveSiteScope } from '../../../shared/core/utils/site-scope.util';
import { validateFileMagicBytes } from '../../../shared/core/validators/magic-bytes.validator';
import type { AuthenticatedUser } from '../../auth/application/auth-user.types';
import { REQUEST_DOCUMENT_VIEWER_ROLES, REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { DELEGATION_MESSAGES, isDelegatedCreator, resolveTargetRequester } from '../domain/eform-delegation';
import { periodError } from '../domain/eform-period';
import { REPAIR_REFUSED, repairRefusal } from '../domain/document-repair';
import { isSignedInApp, signedFormRefusal, type SignedFormRefusal } from '../domain/signed-form-rights';
import { endOfNewPaper } from '../domain/signed-period';
import { needsNoSignedForm, requiredSigners, signerPolicyOf, VPN_2027_RULE_VERSION } from '../domain/signer-policy';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { PREVIEW_FORM_DATA_MAX_BYTES, type PreviewEformPdfDto } from '../dto/preview-eform-pdf.dto';
import { REVISE_REASON_MIN } from '../dto/revise-signed-form.dto';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import type { DocumentViewer } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { assertChatFileCounts, sentBeforeLastEdit } from './signed-form-pick';

export const SIGNED_FORM_MAX_FILES = 3;
export const SIGNED_FORM_MAX_BYTES = 10 * 1024 * 1024;
export const SIGNED_FORM_ALLOWED_EXT: readonly string[] = ['.pdf', '.jpg', '.jpeg', '.png'];
export const SIGNED_FORM_UPLOAD_PATH = join(process.cwd(), 'uploads', GM_APPROVAL_UPLOAD_DIR);

const SAFE_MIME_BY_EXT: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
};

const mimeFromExt = (nameOrPath: string): string => {
    const ext = (extname(nameOrPath) || nameOrPath).toLowerCase();
    return SAFE_MIME_BY_EXT[ext] ?? 'application/octet-stream';
};

const SAFE_STORED_NAME = /^[0-9a-f-]{36}\.(pdf|jpe?g|png)$/i;
const PDF_MIME = 'application/pdf';
const ORIGINAL_SUFFIX = ' (asli)';

/** What became of the latest signed version when IT changed the document number. */
export interface SignedFormRenumber {
    version: number;
    /** Files that now show the new number. */
    updated: number;
    /** Files that could not take it (photos, scans, digitally signed PDFs). */
    skipped: number;
}

const originalName = (fileName: string): string => {
    const ext = extname(fileName);
    return `${fileName.slice(0, fileName.length - ext.length)}${ORIGINAL_SUFFIX}${ext}`;
};
const FILE_NAME_MAX = 200;

export function signedFormFileFilter(
    _req: unknown, file: { originalname?: string }, callback: (error: Error | null, accept: boolean) => void,
): void {
    const ext = extname(file.originalname ?? '').toLowerCase();
    if (SIGNED_FORM_ALLOWED_EXT.includes(ext)) callback(null, true);
    else callback(new BadRequestException('Format file harus PDF, JPG, atau PNG (maks. 10 MB per file)'), false);
}

const MESSAGES = {
    badTicketId: 'ID tiket tidak valid',
    notEform: 'Permintaan ini bukan pengajuan akses E-Form',
    notSimpleFlow: 'Pengajuan ini memakai alur persetujuan aplikasi (alur lama)',
    noFiles: 'Pilih minimal 1 file form yang sudah ditandatangani (PDF, JPG, atau PNG)',
    tooManyFiles: `Maksimal ${SIGNED_FORM_MAX_FILES} file per unggahan`,
    badFile: 'File harus PDF, JPG, atau PNG yang valid dan maksimal 10 MB',
    uploadDenied: 'Hanya pemohon atau tim ICT yang dapat mengunggah form ber-TTD',
    uploadWrongState: 'Pengajuan sudah selesai atau dibatalkan sehingga tidak dapat menerima unggahan baru',
    notIct: 'Hanya tim ICT yang dapat meminta revisi',
    reviseWrongState: 'Tidak ada form ber-TTD yang menunggu pemeriksaan ICT',
    reasonShort: `Alasan revisi minimal ${REVISE_REASON_MIN} karakter`,
    fileNotFound: 'Berkas form ber-TTD tidak ditemukan',
    discardDenied: 'Hanya tim ICT yang dapat membuang form ber-TTD',
    discardWrongState: 'Form ber-TTD ini tidak bisa dibuang',
} as const;

const refusalError = (reason: SignedFormRefusal): Error => {
    if (reason === 'DENIED') return new ForbiddenException(MESSAGES.uploadDenied);
    return new ConflictException(reason === 'WRONG_STATE' ? MESSAGES.uploadWrongState : MESSAGES.notSimpleFlow);
};

/**
 * Handles the simple paper-upload E-Form flow:
 * - live draft PDF preview before submission
 * - versioned upload/re-upload of 1-3 wet-signed files stored privately under uploads/eform-approvals
 * - ICT revision requests (keeping previous versions intact)
 * - authenticated file downloads
 */
@Injectable()
export class EformSignedUploadService {
    private readonly logger = new Logger(EformSignedUploadService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly stepper: RequestFlowStepper,
        private readonly notifier: RequestFlowNotifier,
        private readonly eformPdf: EFormPdfService,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @Optional() private readonly userSignatures?: UserSignatureService,
        @Optional() private readonly audit?: AuditService,
    ) {}

    /** Renders an unsaved draft E-Form PDF for inline preview or download prior to submission. */
    async previewDraftPdf(actor: AuthenticatedUser, dto: PreviewEformPdfDto): Promise<{ buffer: Buffer; fileName: string }> {
        const target = await resolveTargetRequester(actor, dto.requesterId, this.userRepo);
        if (target.isDelegated && dto.formType === EFormType.SYNOLOGY_NAS) {
            throw new BadRequestException(DELEGATION_MESSAGES.nasDeferred);
        }
        if (dto.formType !== EFormType.VPN && dto.kadiv) {
            throw new BadRequestException(KADIV_VPN_ONLY_MESSAGE);
        }
        const now = new Date();
        const startDate = dto.startDate || localDateKey(now, DEFAULT_TIMEZONE);
        if (dto.endDate) {
            const invalidPeriod = periodError(dto.formType, startDate, dto.endDate);
            if (invalidPeriod) throw new BadRequestException(invalidPeriod);
        }
        if (dto.formData && Buffer.byteLength(JSON.stringify(dto.formData), 'utf8') > PREVIEW_FORM_DATA_MAX_BYTES) {
            throw new BadRequestException(`Data isian terlalu besar (maks. ${PREVIEW_FORM_DATA_MAX_BYTES} byte)`);
        }

        const user = target.isDelegated
            ? target.requester
            : await this.userRepo.findOne({
                where: { id: actor.userId },
                relations: ['department'],
            });
        const requesterId = target.isDelegated ? target.requester.id : actor.userId;
        const requesterName = target.isDelegated ? target.requester.fullName : (user?.fullName || actor.fullName);
        let requesterSignatureData: string | null = null;
        if (!target.isDelegated) {
            if (dto.useSavedSignature && this.userSignatures) {
                try {
                    const snap = await this.userSignatures.prepareSigningSnapshot({
                        userId: actor.userId,
                        useSavedSignature: true,
                        signatureSource: 'saved',
                    });
                    requesterSignatureData = snap.signatureData;
                } catch {
                    requesterSignatureData = null;
                }
            } else if (dto.signatureData?.startsWith('data:image/')) {
                requesterSignatureData = dto.signatureData;
            }
        }

        const dept = dto.requesterDepartment?.trim() || user?.department?.name || '-';
        const formData = {
            ...(dto.formData ?? {}),
            ...(dto.synologyAccountStatus ? { synologyAccountStatus: dto.synologyAccountStatus } : {}),
            ...(dto.synologyAccountName?.trim() ? { synologyAccountName: dto.synologyAccountName.trim() } : {}),
            ...(dto.selectedNasServers?.length ? { selectedNasServers: dto.selectedNasServers } : {}),
            ...(dto.requesterDivision?.trim() ? { divisi: dto.requesterDivision.trim() } : {}),
            dariTanggal: startDate,
            sampaiTanggal: dto.endDate ?? '',
        };
        const draftRequest = {
            id: 'draft-preview',
            formType: dto.formType,
            status: EFormStatus.DRAFT,
            approvalMode: dto.formType !== EFormType.VPN && (!target.isDelegated && dto.useAppApproval || dto.formType === EFormType.SYNOLOGY_NAS) ? 'IN_APP' : 'PAPER_UPLOAD',
            requesterId,
            requesterName,
            requesterEmail: user?.email ?? null,
            requesterJobTitle: dto.requesterJobTitle?.trim() || user?.jobTitle || 'Staff',
            requesterDepartment: dept,
            formData,
            requestedWebsites: dto.requestedWebsites ?? '',
            networkPurpose: dto.networkPurpose ?? '',
            termsAccepted: true,
            documentNumber: null,
            createdAt: now,
            signatures: requesterSignatureData
                ? [{ signerRole: 'REQUESTER', signatureData: requesterSignatureData, signerName: requesterName }]
                : [],
        } as unknown as EFormRequest;

        const approvers = await this.previewApprovers(user, dto);
        const buffer = await this.eformPdf.generatePdf(draftRequest, undefined, { qrText: `DRAFT-${dto.formType}/v1`, version: 1 }, approvers);
        const fileName = eformDocumentFileName({ formType: dto.formType, requesterName: draftRequest.requesterName, version: 1 });
        return { buffer, fileName };
    }

    /** Draft picks may be half filled: print what is known; a registered pick must be an active user. */
    private async previewApprovers(requester: User | null, dto: PreviewEformPdfDto): Promise<ApproverSnapshots> {
        const snapshot = async (pick?: ApproverPickDto, label?: string): Promise<ApproverSnapshot | null> => {
            if (!pick) return null;
            let resolved: ApproverSnapshot | null = null;
            if (!pick.userId) {
                resolved = { name: pick.name, jobTitle: pick.jobTitle };
            } else {
                const person = await this.userRepo.findOne({ where: { id: pick.userId, isActive: true }, select: ['id', 'fullName', 'jobTitle'] });
                if (person) resolved = { name: person.fullName, jobTitle: pick.jobTitle?.trim() || person.jobTitle };
            }
            if (resolved && label) {
                const lengthErr = validateVpn2027ApproverText(label, resolved.name, resolved.jobTitle);
                if (lengthErr) throw new BadRequestException(lengthErr);
            }
            return resolved;
        };
        if (dto.formType === EFormType.VPN) {
            // VPN_2027 always prints all 3 columns (Kadep | Kadiv | GM), including empty ones and GM+.
            return {
                manager: await snapshot(dto.manager, 'Kadep'),
                kadiv: await snapshot(dto.kadiv, 'Kadiv'),
                gm: await snapshot(dto.gm, 'GM'),
                omitted: [],
                layout: VPN_2027_RULE_VERSION,
            };
        }
        // A signer still missing prints an empty column, but not one this requester does not need.
        const need = requiredSigners(signerPolicyOf(requester), dto.formType);
        const omitted = [...(!dto.manager && !need.manager ? ['MANAGER' as const] : []), ...(!dto.gm && !need.gm ? ['GM' as const] : [])];
        return { manager: await snapshot(dto.manager), gm: await snapshot(dto.gm), omitted };
    }

    /** Uploads 1-3 signed form files as a new version (preserving all prior versions on disk and in DB). */
    async upload(
        actor: FlowActor,
        ticketId: string,
        files: Express.Multer.File[] | undefined,
        options?: { initial?: boolean; /** ICT picks another form for a document that is already final. */ repair?: boolean; chat?: { messageId?: string; attachmentPath?: string } },
    ): Promise<EFormSignedUpload> {
        let txResult: { ctx: FlowContext; saved: EFormSignedUpload; isReupload: boolean; quiet: boolean; publish: () => Promise<void> } | { already: EFormSignedUpload };
        let committed = false;
        let fromChat: Express.Multer.File | null = null;
        let source: ChatAttachment | null = null;
        try {
            if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
            if (!files?.length && options?.chat) {
                // A file already sent in this ticket's chat: copied into the signed-form folder, the chat keeps its own.
                source = await loadChatAttachment(this.dataSource.manager, ticketId, options.chat.messageId, options.chat.attachmentPath,
                    { extensions: SIGNED_FORM_ALLOWED_EXT, maxBytes: SIGNED_FORM_MAX_BYTES });
                const storedName = await copyChatAttachment(source, SIGNED_FORM_UPLOAD_PATH);
                fromChat = { filename: storedName, originalname: source.name, size: source.size, path: join(SIGNED_FORM_UPLOAD_PATH, storedName) } as Express.Multer.File;
            }
            const list = fromChat ? [fromChat] : files ?? [];
            if (list.length === 0) throw new BadRequestException(MESSAGES.noFiles);
            if (list.length > SIGNED_FORM_MAX_FILES) throw new BadRequestException(MESSAGES.tooManyFiles);
            for (const file of list) {
                const ext = extname(file.originalname ?? '').toLowerCase();
                if (!SIGNED_FORM_ALLOWED_EXT.includes(ext) || file.size > SIGNED_FORM_MAX_BYTES || !validateFileMagicBytes(file)) {
                    throw new BadRequestException(MESSAGES.badFile);
                }
            }

            txResult = await this.dataSource.transaction(async (manager) => {
                const ctx = await this.reader.load(ticketId, manager, true);
                if (!ctx.eform) throw new ConflictException(MESSAGES.notEform);
                const inApp = isSignedInApp(ctx.eform);
                const isIct = this.isSiteIct(actor, ctx.ticket.siteId);
                const repair = Boolean(options?.repair);
                if (repair) this.assertMayRepair(ctx, isIct);
                const refusal = repair
                    ? null
                    : signedFormRefusal(ctx.eform, {
                        isRequester: actor.userId === ctx.requesterId,
                        isIct,
                        isDelegatedCreator: isDelegatedCreator(actor, ctx.ticket.createdById),
                    });
                if (refusal) throw refusalError(refusal);
                // The requester cannot see internal notes, so a file in one does not exist for them.
                if (source?.internal && !isIct) throw new BadRequestException(CHAT_FILE_MESSAGES.missing);
                const chat = source && !source.internal ? { path: options!.chat!.attachmentPath!, senderName: source.senderName } : null;

                const latest = await manager.findOne(EFormSignedUpload, {
                    where: { eformRequestId: ctx.eform.id },
                    order: { version: 'DESC' },
                });
                // Pressed twice, or by the requester and ICT at once: this chat file already is the form in use.
                if (chat && latest?.status === 'PENDING_REVIEW' && latest.files[0]?.chat?.path === chat.path) return { already: latest };
                if (chat && latest) await assertChatFileCounts(manager, ctx.eform.id, chat.path);
                // Its paper may show an older end date: ICT has to read it before giving the access (see `uploadEndOf`).
                const sentBeforeEdit = source ? await sentBeforeLastEdit(manager, ctx.flow.id, options!.chat!.messageId!) : false;
                const version = (latest?.version ?? 0) + 1;
                const isReupload = Boolean(latest);

                await manager.update(
                    EFormSignedUpload,
                    { eformRequestId: ctx.eform.id, status: 'PENDING_REVIEW' },
                    { status: 'SUPERSEDED' },
                );

                const fileMeta: SignedUploadFileMeta[] = list.map((f) => {
                    const storedName = basename(f.filename || f.path);
                    const safeExt = extname(storedName) || extname(f.originalname ?? '');
                    return {
                        id: randomUUID(),
                        storedName,
                        fileName: basename(f.originalname || 'form-ttd').slice(0, FILE_NAME_MAX),
                        mimeType: mimeFromExt(safeExt),
                        sizeBytes: f.size,
                        ...(chat ? { chat } : {}),
                        ...(sentBeforeEdit ? { sentBeforeEdit } : {}),
                        ...(repair ? { forRepair: true } : {}),
                    };
                });

                const saved = await manager.save(EFormSignedUpload, manager.create(EFormSignedUpload, {
                    eformRequestId: ctx.eform.id,
                    version,
                    uploadedById: actor.userId,
                    // Not used until the corrected document is saved with it, so a closed screen or tab leaves nothing behind.
                    status: repair ? 'DISCARDED' : 'PENDING_REVIEW',
                    files: fileMeta,
                    signedEndDate: sentBeforeEdit ? null : endOfNewPaper(ctx.eform),
                }));

                // Nothing changes on the ticket until the corrected document is saved: that step tells the requester.
                if (repair) return { ctx, saved, isReupload, quiet: true, publish: async () => undefined };
                if (!inApp) {
                    await manager.update(EFormRequest, { id: ctx.eform.id }, { status: EFormStatus.PENDING_ICT, signedUploadReminderSentAt: null });
                }

                // The requester reads this line, but not the internal note.
                const fromChatText = source && !source.internal ? ` dari chat (${source.name})` : '';
                const text = options?.initial
                    ? `${actor.fullName} melampirkan form ber-TTD (v${version})`
                    : isReupload
                    ? `${actor.fullName} mengunggah ulang form ber-TTD${fromChatText} (v${version})`
                    : `${actor.fullName} mengunggah form ber-TTD${fromChatText} (v${version})`;
                const publish = await this.stepper.tellWithin(manager, ctx, {
                    actorId: actor.userId,
                    phase: 'UPLOADED',
                    target: TicketStatus.IN_PROGRESS,
                    text,
                });
                return { ctx, saved, isReupload, quiet: inApp, publish };
            });
            committed = true;
        } catch (err) {
            if (!committed) await this.removeFiles(fromChat ? [fromChat] : files);
            throw err;
        }

        if ('already' in txResult) {
            await this.removeFiles(fromChat ? [fromChat] : undefined);
            return txResult.already;
        }
        const { ctx, saved, isReupload, quiet, publish } = txResult;
        try {
            await publish();
        } catch (err: any) {
            this.logger.warn(`Failed publishing signed-upload message for ${ticketId}: ${err?.message ?? err}`);
        }
        try {
            if (!quiet) await this.notifier.tellIctOnUpload(ctx, actor.userId, saved.version, isReupload);
        } catch (err: any) {
            this.logger.warn(`Failed notifying ICT on signed-upload for ${ticketId}: ${err?.message ?? err}`);
        }
        try {
            this.audit?.logAsync({
                userId: actor.userId,
                action: AuditAction.EFORM_SIGNED_UPLOAD,
                entityType: 'EFormRequest',
                entityId: ctx.eform!.id,
                description: `${isReupload ? 'Re-uploaded' : 'Uploaded'} signed E-Form v${saved.version}`,
                newValue: { ticketId, version: saved.version, files: saved.files.map((f) => f.fileName) },
            });
        } catch (err: any) {
            this.logger.warn(`Failed logging audit on signed-upload for ${ticketId}: ${err?.message ?? err}`);
        }
        return saved;
    }

    /**
     * IT takes back a wrong file it stored on an older request that is signed in the app (there is no revision to ask
     * for). It would otherwise be taken for the form in use; the file stays as history, for IT only.
     */
    async discard(actor: FlowActor, ticketId: string, uploadId: string): Promise<{ discarded: true }> {
        const eformId = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            if (!this.isSiteIct(actor, ctx.ticket.siteId)) throw new ForbiddenException(MESSAGES.discardDenied);
            if (!ctx.eform) throw new ConflictException(MESSAGES.discardWrongState);
            if (!isSignedInApp(ctx.eform) || signedFormRefusal(ctx.eform, { isRequester: false, isIct: true })) throw new ConflictException(MESSAGES.discardWrongState);
            const upload = await manager.findOne(EFormSignedUpload, { where: { id: uploadId, eformRequestId: ctx.eform.id } });
            if (!upload) throw new NotFoundException(MESSAGES.fileNotFound);
            // A voided version stays the mark that older ones no longer count; one a final document was made from stays its source.
            if (upload.status !== 'PENDING_REVIEW' && upload.status !== 'SUPERSEDED') throw new ConflictException(MESSAGES.discardWrongState);
            const revisions = await manager.find(RequestDocumentRevision, { where: { flowId: ctx.flow.id }, select: ['id', 'signedFormSource'] });
            if (revisions.some((r) => r.signedFormSource?.uploadId === upload.id)) throw new ConflictException(MESSAGES.discardWrongState);
            await manager.update(EFormSignedUpload, { id: upload.id }, { status: 'DISCARDED', reviewedById: actor.userId, reviewedAt: new Date() });
            return ctx.eform.id;
        });
        this.audit?.logAsync({
            userId: actor.userId, action: AuditAction.EFORM_SIGNED_REVISION, entityType: 'EFormRequest', entityId: eformId,
            description: 'Discarded a wrong signed form', newValue: { ticketId, uploadId },
        });
        return { discarded: true };
    }

    /** ICT refuses the uploaded signed form with a reason and sends it back to the user for re-upload. */
    async revise(actor: FlowActor, ticketId: string, reason: string): Promise<EFormSignedUpload> {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.notIct);
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const trimmed = reason?.trim() ?? '';
        if (trimmed.length < REVISE_REASON_MIN) throw new BadRequestException(MESSAGES.reasonShort);

        const { ctx, updated, publish } = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            if (!ctx.eform) throw new ConflictException(MESSAGES.notEform);
            if (ctx.eform.approvalMode !== 'PAPER_UPLOAD') throw new ConflictException(MESSAGES.notSimpleFlow);
            if (ctx.eform.status !== EFormStatus.PENDING_ICT) throw new ConflictException(MESSAGES.reviseWrongState);

            const latest = await manager.findOne(EFormSignedUpload, {
                where: { eformRequestId: ctx.eform.id, status: Not('DISCARDED') },
                order: { version: 'DESC' },
            });
            if (!latest) throw new ConflictException(MESSAGES.reviseWrongState);

            latest.status = 'REVISION_REQUESTED';
            latest.revisionReason = trimmed;
            latest.reviewedById = actor.userId;
            latest.reviewedAt = new Date();
            const updated = await manager.save(EFormSignedUpload, latest);

            await manager.update(EFormRequest, { id: ctx.eform.id }, {
                // Nobody had to sign: ICT can go on without a new one.
                status: needsNoSignedForm(ctx.flow) ? EFormStatus.PENDING_ICT : EFormStatus.AWAITING_SIGNED_UPLOAD,
                signedUploadReminderSentAt: null,
            });

            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId,
                phase: 'REVISION_REQUESTED',
                target: TicketStatus.IN_PROGRESS,
                reason: trimmed,
                text: `${actor.fullName} meminta revisi form ber-TTD (v${latest.version}): ${trimmed}`,
            });
            return { ctx, updated, publish };
        });

        await publish();
        await this.notifier.tellRequester(ctx, 'Revisi form ber-TTD diminta', `${ctx.ticket.ticketNumber}: ${trimmed}`);
        this.audit?.logAsync({
            userId: actor.userId,
            action: AuditAction.EFORM_SIGNED_REVISION,
            entityType: 'EFormRequest',
            entityId: ctx.eform!.id,
            description: `Requested revision on signed E-Form v${updated.version}`,
            newValue: { ticketId, version: updated.version, reason: trimmed },
        });
        return updated;
    }

    /** Authenticated stream/download of one stored file from a specific upload version. */
    async getFile(
        viewer: DocumentViewer,
        ticketId: string,
        uploadId: string,
        fileId: string,
    ): Promise<{ path: string; fileName: string; mimeType: string }> {
        const ctx = await this.reader.load(ticketId);
        if (!ctx.eform) throw new ConflictException(MESSAGES.notEform);
        this.assertCanView(viewer, ctx.requesterId, ctx.flow.managerId, ctx.flow.kadivId ?? null, ctx.flow.gmId, ctx.ticket.siteId, ctx.ticket.createdById);

        const upload = await this.dataSource.manager.findOne(EFormSignedUpload, {
            where: { id: uploadId, eformRequestId: ctx.eform.id },
        });
        // Possibly someone else's form: for anyone but IT of the site it does not exist.
        if (upload?.status === 'DISCARDED' && !this.isSiteIct(viewer, ctx.ticket.siteId)) throw new NotFoundException(MESSAGES.fileNotFound);
        const meta = upload?.files.find((f) => f.id === fileId);
        const asOriginal = meta ? null : upload?.files.find((f) => f.original?.id === fileId) ?? null;
        const storedName = meta?.storedName ?? asOriginal?.original?.storedName;
        if (!storedName || !SAFE_STORED_NAME.test(storedName)) {
            throw new NotFoundException(MESSAGES.fileNotFound);
        }
        return {
            path: join(SIGNED_FORM_UPLOAD_PATH, storedName),
            fileName: meta ? meta.fileName : originalName(asOriginal!.fileName),
            mimeType: mimeFromExt(storedName),
        };
    }

    /**
     * After IT changed the document number: prints the new number over the old one in each PDF of the latest signed
     * version. The uploader's file is kept as `original`; older versions stay as they were uploaded. A file that cannot
     * take it (photo, scan, digitally signed PDF) is left alone. Returns null when nothing was uploaded yet.
     */
    async renumberLatest(eformRequestId: string, oldNo: string, newNo: string, actorId: string): Promise<SignedFormRenumber | null> {
        const latest = await this.dataSource.manager.findOne(EFormSignedUpload, { where: { eformRequestId, status: Not('DISCARDED') }, order: { version: 'DESC' } });
        // A stale version has to be signed again anyway, on a form that already carries the new number.
        if (!latest || latest.status === 'STALE') return null;
        const outcome = await Promise.all(latest.files.map((f) => this.renumberFile(f, oldNo, newNo)));
        const files = outcome.map((o) => o.meta);
        const updated = outcome.filter((o) => o.changed).length;
        if (updated > 0) {
            await this.dataSource.manager.update(EFormSignedUpload, { id: latest.id }, { files });
            await Promise.all(outcome.map((o) => (o.discard ? this.removeStored(o.discard) : undefined)));
            this.audit?.logAsync({
                userId: actorId, action: AuditAction.EFORM_DOCUMENT_NUMBER_UPDATE, entityType: 'EFormRequest', entityId: eformRequestId,
                description: `Rewrote document number in signed E-Form v${latest.version}`,
                oldValue: { documentNumber: oldNo }, newValue: { documentNumber: newNo, files: updated },
            });
        }
        return { version: latest.version, updated, skipped: latest.files.length - updated };
    }

    /** One file of the version: a new stamped copy, the original back (number changed back to the paper's), or as is. */
    private async renumberFile(f: SignedUploadFileMeta, oldNo: string, newNo: string): Promise<{ meta: SignedUploadFileMeta; changed: boolean; discard?: string }> {
        const unchanged = { meta: f, changed: false };
        if (f.mimeType !== PDF_MIME || !SAFE_STORED_NAME.test(f.storedName)) return unchanged;
        if (f.original && f.numberUpdate?.from === newNo) {
            const { numberUpdate: _n, original, ...rest } = f;
            return { meta: { ...rest, id: original.id, storedName: original.storedName, sizeBytes: original.sizeBytes }, changed: true, discard: f.storedName };
        }
        let source: Buffer;
        try {
            source = await fs.readFile(join(SIGNED_FORM_UPLOAD_PATH, f.storedName));
        } catch (err: any) {
            this.logger.warn(`Signed form ${f.storedName} unreadable for renumbering: ${err?.message ?? err}`);
            return unchanged;
        }
        const stamped = await stampDocumentNumber(source, oldNo, newNo);
        if (!stamped.ok) return unchanged;
        const storedName = `${randomUUID()}.pdf`;
        await fs.writeFile(join(SIGNED_FORM_UPLOAD_PATH, storedName), stamped.buffer);
        return {
            meta: {
                ...f,
                id: randomUUID(),
                storedName,
                sizeBytes: stamped.buffer.length,
                numberUpdate: { from: f.numberUpdate?.from ?? oldNo, to: newNo, at: new Date().toISOString() },
                original: f.original ?? { id: f.id, storedName: f.storedName, sizeBytes: f.sizeBytes },
            },
            changed: true,
            // An earlier stamped copy is iDesk's own output, not evidence: only the uploader's file is kept.
            discard: f.original ? f.storedName : undefined,
        };
    }

    private async removeStored(storedName: string): Promise<void> {
        await fs.unlink(join(SIGNED_FORM_UPLOAD_PATH, basename(storedName))).catch((err) => {
            if (err?.code !== 'ENOENT') this.logger.warn(`Failed removing stamped copy ${storedName}: ${err?.message ?? err}`);
        });
    }

    private assertMayRepair(ctx: FlowContext, isIct: boolean): void {
        const refusal = repairRefusal(ctx.eform!, isIct, localDateKey(new Date(), DEFAULT_TIMEZONE));
        if (refusal === 'DENIED') throw new ForbiddenException(REPAIR_REFUSED.DENIED);
        if (refusal) throw new ConflictException(REPAIR_REFUSED[refusal]);
    }

    private isSiteIct(actor: Pick<FlowActor, 'role' | 'siteId'>, siteId: string | null | undefined): boolean {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) return false;
        const scope = resolveSiteScope(actor);
        return scope.mode === 'all' || (scope.mode === 'site' && scope.siteId === siteId);
    }

    private assertCanView(
        viewer: DocumentViewer,
        requesterId: string,
        managerId: string | null,
        kadivId: string | null,
        gmId: string | null,
        siteId: string | null,
        ticketCreatedById: string | null | undefined,
    ): void {
        if (viewer.userId === requesterId || viewer.userId === managerId || viewer.userId === kadivId || viewer.userId === gmId) return;
        if (isDelegatedCreator(viewer, ticketCreatedById)) return;
        if (!REQUEST_DOCUMENT_VIEWER_ROLES.includes(viewer.role)) {
            throw new ForbiddenException('Tidak berhak membuka berkas form ini');
        }
        assertSiteAccess(viewer, siteId);
    }

    private async removeFiles(files: Express.Multer.File[] | undefined): Promise<void> {
        for (const file of files ?? []) {
            const name = file.filename ?? (file.path ? basename(file.path) : undefined);
            if (!name) continue;
            await fs.unlink(join(SIGNED_FORM_UPLOAD_PATH, basename(name))).catch((err) => {
                if (err?.code !== 'ENOENT') this.logger.warn(`Failed cleaning upload ${name}: ${err?.message ?? err}`);
            });
        }
    }
}

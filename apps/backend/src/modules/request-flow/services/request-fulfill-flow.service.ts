import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { EFormCredentialService } from '../../eform-request/eform-credential.service';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { CREDENTIAL_READER_ROLES } from '../../eform-request/eform-roles.constants';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { UserSignatureService } from '../../users/user-signature.service';
import { assertLocalIct, REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { accessDataError } from '../domain/access-data';
import { ACCESS_ISSUE_KEY } from '../domain/access-issue';
import { SIGNED_END_KEY, signedEndOf } from '../domain/signed-period';
import { periodError, vpnPeriodError } from '../domain/eform-period';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { FULFILL_NOTE_MIN, type FulfillDto } from '../dto/fulfill.dto';
import { DataSource, EntityManager } from 'typeorm';
import { APP_GRANT_LABEL, PAPER_GRANT_LABEL } from '../domain/grant-revision';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { completedStepText, finishWithoutConfirmation } from './request-final-step.helper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    badTicketId: 'ID tiket tidak valid',
    notEform: 'Permintaan ini bukan pengajuan akses',
    notFulfilling: 'Pengajuan ini tidak sedang menunggu pemberian akses',
    notWaitingUpload: 'Pengajuan ini tidak sedang menunggu unggah form ber-TTD dari pemohon',
    administrativeOnly: 'Penutupan administratif hanya menerima alasan, tanpa data pemberian akses atau tanda tangan',
    closedWithoutAccess: 'Ditutup tanpa pemberian akses',
    credentialsRequired: 'Username dan password wajib diisi',
    noteRequired: `Catatan wajib diisi (minimal ${FULFILL_NOTE_MIN} karakter)`,
    denied: 'Tidak berhak membuka kredensial ini',
    notReady: 'Kredensial belum tersedia',
} as const;

const ICT_SIGNER_ROLE = 'ICT';

export interface FulfillResult { status: EFormStatus; mode: FulfillDto['mode'] }
export interface CredentialsView { username: string; password: string; passwordKept: boolean; server: string; note: string; provisionedAt: Date }

/** IT gives an e-form access on its request ticket; the requester (and IT of the site) can read the credentials back. */
@Injectable()
export class RequestFulfillFlowService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly credentialCrypto: EFormCredentialService,
        private readonly documents: RequestDocumentService,
        private readonly stepper: RequestFlowStepper,
        private readonly notifier: RequestFlowNotifier,
        private readonly audit: AuditService,
        @Optional() private readonly userSignatures?: UserSignatureService,
        @Optional() private readonly hardware?: HardwareRequestCommandService,
    ) {}

    async fulfill(actor: FlowActor, ticketId: string, dto: FulfillDto, request?: Request): Promise<FulfillResult> {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.notIct);
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        this.checkInput(dto);
        if (dto.withoutRequester) return this.closeWithoutAccess(actor, ticketId, dto, request);

        const wantsSig = Boolean(dto.signatureData || dto.useSavedSignature);
        const sig = wantsSig
            ? await prepareSigningSnapshot(this.userSignatures, {
                userId: actor.userId,
                signatureData: dto.signatureData,
                useSavedSignature: dto.useSavedSignature,
                signatureSource: dto.signatureSource,
                saveForNext: dto.saveForNext,
            })
            : null;

        const { ctx, publish, finished } = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            const eform = ctx.eform;
            if (!eform) throw new ConflictException(MESSAGES.notEform);
            if (eform.status !== EFormStatus.PENDING_ICT) throw new ConflictException(MESSAGES.notFulfilling);
            if (!sig && eform.approvalMode !== 'PAPER_UPLOAD') throw new BadRequestException('Tanda tangan wajib diisi');
            const dataError = accessDataError(eform.formType, dto, eform.formData?.sampaiTanggal);
            if (dataError) throw new BadRequestException(dataError);
            this.checkExpiry(eform, dto.accessExpiresAt);

            // A retry after an issue replaces what IT gave before, except a password that stays valid.
            const previous = dto.passwordKept ? await manager.findOne(EFormCredential, { where: { eformRequestId: eform.id } }) : null;
            await manager.delete(EFormCredential, { eformRequestId: eform.id });
            await manager.delete(EFormSignature, { eformRequestId: eform.id, signerRole: ICT_SIGNER_ROLE });
            if (dto.mode === 'CREDENTIALS') await this.storeCredentials(manager, eform, actor, dto, previous);
            if (sig) {
                await manager.save(EFormSignature, manager.create(EFormSignature, {
                    eformRequestId: eform.id,
                    signerId: actor.userId,
                    signerName: actor.fullName,
                    signatureData: sig.signatureData,
                    how: 'digital',
                    signerRole: ICT_SIGNER_ROLE,
                }));
            }
            const paperMode = eform.approvalMode === 'PAPER_UPLOAD';
            if (paperMode) {
                const latestUpload = await manager.findOne(EFormSignedUpload, {
                    where: { eformRequestId: eform.id },
                    order: { version: 'DESC' },
                });
                if (latestUpload) {
                    await manager.update(EFormSignedUpload, { id: latestUpload.id }, {
                        status: 'VALIDATED',
                        reviewedById: actor.userId,
                        reviewedAt: new Date(),
                    });
                }
            }
            await manager.update(EFormRequest, { id: eform.id }, {
                status: paperMode ? EFormStatus.CONFIRMED : EFormStatus.AWAITING_CONFIRMATION,
                currentApproverId: null,
                ...(paperMode ? { resolvedAt: new Date() } : {}),
                formData: this.fulfilledFormData(eform.formData, dto) as never,
            });
            if (paperMode) {
                await this.documents.bump(ctx.flow.id, 'FIN', `${PAPER_GRANT_LABEL} — ${actor.fullName}`, actor.userId, manager);
                // RESOLVED, not CLOSED: until the ticket closes by itself the requester can report the access does not work.
                const publish = await this.stepper.tellWithin(manager, ctx, {
                    actorId: actor.userId,
                    phase: 'FULFILLED',
                    target: TicketStatus.RESOLVED,
                    text: `Form valid & akses diberikan oleh ${actor.fullName}`,
                    ...(sig ? { signatureSource: sig.source, savedForNext: sig.shouldSaveForNext } : {}),
                });
                return { ctx, publish, finished: true };
            }
            await this.documents.bump(ctx.flow.id, 'DIG', APP_GRANT_LABEL, actor.userId, manager);
            const finished = dto.complete ? await finishWithoutConfirmation(manager, { hardware: this.hardware!, documents: this.documents }, ctx, actor) : null;
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId,
                phase: 'FULFILLED',
                target: TicketStatus.RESOLVED,
                text: finished ? completedStepText('Akses diberikan') : `Akses diberikan — ${ctx.requesterName} diminta mencoba`,
                ...(dto.note?.trim() ? { resolutionNote: dto.note.trim() } : {}),
                ...(sig ? { signatureSource: sig.source, savedForNext: sig.shouldSaveForNext } : {}),
            });
            return { ctx, publish, finished: Boolean(finished) };
        });

        const savedForNext = sig
            ? await persistSavedSignatureAfterCommit(this.userSignatures, {
                userId: actor.userId,
                signatureData: sig.signatureData,
                shouldSaveForNext: sig.shouldSaveForNext,
                request,
            })
            : false;

        // After the commit: one audit entry, one chat message, one notice to the requester; neither can fail the step.
        this.audit.logAsync({
            userId: actor.userId,
            action: AuditAction.EFORM_FULFILL,
            entityType: 'EFormRequest',
            entityId: ctx.eform!.id,
            description: `Gave E-Form access ${dto.mode === 'CREDENTIALS' ? 'with' : 'without'} credentials`,
            newValue: {
                ticketId: ctx.ticket.id,
                mode: dto.mode,
                passwordKept: Boolean(dto.passwordKept),
                accessExpiresAt: dto.accessExpiresAt ?? null,
                confirmationSkipped: finished,
                ...(sig ? { signatureSource: sig.source, savedForNext: Boolean(sig.shouldSaveForNext && savedForNext) } : {}),
            },
            request,
        });
        await publish();
        await this.notifier.tellRequester(ctx, 'Akses aktif', finished
            ? `Akses untuk permintaan Anda (${ctx.ticket.ticketNumber}) sudah diberikan. Kalau belum berfungsi, tekan "Akses belum berfungsi" di tiket sebelum tiket tertutup otomatis.`
            : `Akses untuk permintaan Anda (${ctx.ticket.ticketNumber}) sudah diberikan. Silakan coba dan konfirmasi.`);
        return { status: finished ? EFormStatus.CONFIRMED : EFormStatus.AWAITING_CONFIRMATION, mode: dto.mode };
    }

    private async closeWithoutAccess(actor: FlowActor, ticketId: string, dto: FulfillDto, request?: Request): Promise<FulfillResult> {
        const note = dto.note!.trim();
        const closure = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            const eform = ctx.eform;
            if (!eform) throw new ConflictException(MESSAGES.notEform);
            assertLocalIct(actor, ctx.ticket.siteId, eform.siteId);
            if (eform.status === EFormStatus.CANCELLED && eform.formData?.administrativeClosureReason) return null;
            if (eform.approvalMode !== 'PAPER_UPLOAD' || eform.status !== EFormStatus.AWAITING_SIGNED_UPLOAD) {
                throw new ConflictException(MESSAGES.notWaitingUpload);
            }

            // Preserve submitted answers, not fulfillment metadata from an earlier attempt.
            const { fulfillmentNotes, fulfilledAccountName, fulfilledWithoutCredentials, resolvedWithoutRequester, [ACCESS_ISSUE_KEY]: _issue, ...answers } = eform.formData ?? {};
            await manager.delete(EFormCredential, { eformRequestId: eform.id });
            await manager.delete(EFormSignature, { eformRequestId: eform.id, signerRole: ICT_SIGNER_ROLE });
            await manager.update(EFormRequest, { id: eform.id }, {
                status: EFormStatus.CANCELLED, resolvedAt: new Date(), currentApproverId: null,
                formData: { ...answers, administrativeClosureReason: note } as never,
            });
            await this.documents.bump(ctx.flow.id, 'FIN', MESSAGES.closedWithoutAccess, actor.userId, manager);
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId, phase: 'CLOSED_WITHOUT_ACCESS', target: TicketStatus.CLOSED,
                reason: note, text: `${MESSAGES.closedWithoutAccess}: ${note}`,
            });
            return { ctx, publish };
        });
        if (closure) {
            const { ctx, publish } = closure;
            this.audit.logAsync({
                userId: actor.userId, action: AuditAction.EFORM_CLOSED_WITHOUT_ACCESS,
                entityType: 'EFormRequest', entityId: ctx.eform!.id, description: MESSAGES.closedWithoutAccess,
                newValue: { ticketId, reason: note }, request,
            });
            await publish();
            await this.notifier.tellRequester(ctx, MESSAGES.closedWithoutAccess, `${ctx.ticket.ticketNumber}: ${note}`);
        }
        return { status: EFormStatus.CANCELLED, mode: dto.mode };
    }

    /** The requester, or ICT of the request's site. Every read is written to the audit trail (never the secrets). */
    async credentials(actor: FlowActor, ticketId: string): Promise<CredentialsView> {
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const ctx = await this.reader.load(ticketId);
        const eform = ctx.eform;
        if (!eform) throw new ConflictException(MESSAGES.notEform);

        const isRequester = actor.userId === ctx.requesterId;
        if (!isRequester && !CREDENTIAL_READER_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.denied);
        // The requester keeps access when another site's IT handled the request; staff stay site-scoped.
        if (!isRequester) assertSiteAccess(actor, ctx.ticket.siteId);

        if (eform.status === EFormStatus.CANCELLED && eform.formData?.administrativeClosureReason) {
            throw new NotFoundException(MESSAGES.notReady);
        }
        const row = await this.dataSource.manager.findOne(EFormCredential, { where: { eformRequestId: eform.id } });
        if (!row) throw new NotFoundException(MESSAGES.notReady);
        // The read is written to the audit trail first: if that fails, nothing is decrypted or disclosed.
        await this.audit.log({
            userId: actor.userId, action: AuditAction.CREDENTIALS_VIEWED, entityType: 'EFormRequest', entityId: eform.id,
            description: 'Viewed E-Form credentials',
        });
        const view: CredentialsView = {
            username: this.credentialCrypto.decrypt(row.encryptedUsername, row.iv, row.authTag),
            password: this.credentialCrypto.decryptPassword(row),
            passwordKept: Boolean(row.passwordKept),
            server: row.vpnServer ?? '',
            note: row.notes ?? '',
            provisionedAt: row.provisionedAt,
        };
        return view;
    }

    private checkInput(dto: FulfillDto): void {
        if ((dto.mode === 'NO_CREDENTIALS' || dto.withoutRequester) && (dto.note?.trim().length ?? 0) < FULFILL_NOTE_MIN) {
            throw new BadRequestException(MESSAGES.noteRequired);
        }
        if (dto.withoutRequester) {
            const { mode, note, withoutRequester, ...grantFields } = dto;
            if (mode !== 'NO_CREDENTIALS' || Object.values(grantFields).some((value) => value !== undefined)) {
                throw new BadRequestException(MESSAGES.administrativeOnly);
            }
        } else if (dto.mode === 'CREDENTIALS' && (!dto.username?.trim() || (!dto.password && !dto.passwordKept))) {
            throw new BadRequestException(MESSAGES.credentialsRequired);
        }
    }

    private checkExpiry(eform: EFormRequest, accessExpiresAt?: string): void {
        if (!accessExpiresAt) {
            const kept = eform.formType === EFormType.VPN ? vpnPeriodError(eform) : null;
            if (kept) throw new BadRequestException(kept);
            return;
        }
        const today = localDateKey(new Date(), DEFAULT_TIMEZONE);
        if (accessExpiresAt < today) {
            throw new BadRequestException('Tanggal berakhir tidak boleh sebelum hari ini');
        }
        const rawStart = typeof eform.formData?.dariTanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(eform.formData.dariTanggal)
            ? eform.formData.dariTanggal
            : localDateKey(eform.submittedAt ?? eform.createdAt ?? new Date(), DEFAULT_TIMEZONE);
        const err = periodError(eform.formType, rawStart, accessExpiresAt);
        if (err) throw new BadRequestException(err);
    }

    private async storeCredentials(manager: EntityManager, eform: EFormRequest, actor: FlowActor, dto: FulfillDto, previous: EFormCredential | null): Promise<void> {
        const user = this.credentialCrypto.encrypt(dto.username!.trim());
        const pass = dto.passwordKept ? null : this.credentialCrypto.encrypt(dto.password!);
        // Kept: the stored password (if there ever was one) moves along, still encrypted.
        const password = pass
            ? { encryptedPassword: pass.ciphertext, passwordIv: pass.iv, passwordAuthTag: pass.authTag }
            : { encryptedPassword: previous?.encryptedPassword ?? null, passwordIv: previous?.passwordIv ?? null, passwordAuthTag: previous?.passwordAuthTag ?? null };
        const expiryStr = dto.accessExpiresAt ?? (typeof eform.formData?.sampaiTanggal === 'string' && eform.formData.sampaiTanggal ? eform.formData.sampaiTanggal : undefined);
        const accessExpiresAt = expiryStr ? new Date(`${expiryStr}T00:00:00+07:00`) : null;
        await manager.save(EFormCredential, manager.create(EFormCredential, {
            eformRequestId: eform.id,
            encryptedUsername: user.ciphertext, iv: user.iv, authTag: user.authTag,
            ...password,
            passwordKept: Boolean(dto.passwordKept),
            // An e-mail account has no server to hand over.
            vpnServer: eform.formType === EFormType.EMAIL ? '' : dto.server?.trim() ?? '',
            notes: dto.note ?? '',
            provisionedById: actor.userId,
            accessCreatedAt: new Date(),
            ...(accessExpiresAt && !Number.isNaN(accessExpiresAt.getTime()) ? { accessExpiresAt } : {}),
        }));
    }

    /** The legacy keys the e-form pages and the PDF read; earlier values of a retried fulfilment are dropped. */
    private fulfilledFormData(current: Record<string, unknown> | null, dto: FulfillDto): Record<string, unknown> {
        const { fulfillmentNotes: _notes, fulfilledAccountName: _account, resolvedWithoutRequester: _wr, [ACCESS_ISSUE_KEY]: _issue, ...rest } = current ?? {};
        const withoutCredentials = dto.mode === 'NO_CREDENTIALS';
        const trimmedNote = dto.note?.trim();
        // Kept before the date below replaces the one the paper was signed for; unknown (older grants) stays unknown.
        const signedEnd = signedEndOf({ formData: current });
        return {
            ...rest,
            ...(signedEnd === null ? {} : { [SIGNED_END_KEY]: signedEnd }),
            ...(dto.accessExpiresAt !== undefined ? { sampaiTanggal: dto.accessExpiresAt || '' } : {}),
            ...(withoutCredentials && trimmedNote ? { fulfillmentNotes: trimmedNote } : {}),
            ...(dto.accountName ? { fulfilledAccountName: dto.accountName } : {}),
            fulfilledWithoutCredentials: withoutCredentials,
        };
    }
}

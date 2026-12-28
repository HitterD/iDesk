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
import { ACCESS_DATA_ERROR, accessDataError } from '../domain/access-data';
import { ACCESS_ISSUE_KEY, ACCESS_KEPT_KEY, GIVEN_END_KEY } from '../domain/access-issue';
import { currentEndOf, isLongerThanSigned, PERIOD_REFUSED, SIGNED_END_KEY, signedEndOf } from '../domain/signed-period';
import { periodError, vpnPeriodError } from '../domain/eform-period';
import { CLOSED_KEEPING_ACCESS_LABEL, CLOSED_WITHOUT_ACCESS_LABEL } from '../domain/flow-phase';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { FULFILL_NOTE_MIN, type FulfillDto } from '../dto/fulfill.dto';
import { DataSource, EntityManager, Not } from 'typeorm';
import { APP_GRANT_LABEL, PAPER_GRANT_LABEL } from '../domain/grant-revision';
import { FinalDocumentService, type FinalDocumentInput } from './final-document.service';
import { keptAccessMarks } from './kept-access';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { completedStepText, finishWithoutConfirmation } from './request-final-step.helper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';
import { paperEndOf, paperOf, type SignedFormPick } from './signed-form-pick';
import { signOpenStepsOnPaper } from './signed-form-steps';

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    badTicketId: 'ID tiket tidak valid',
    notEform: 'Permintaan ini bukan pengajuan akses',
    notFulfilling: 'Pengajuan ini tidak sedang menunggu pemberian akses',
    notWaitingUpload: 'Pengajuan ini tidak sedang menunggu unggah form ber-TTD dari pemohon',
    administrativeOnly: 'Penutupan administratif hanya menerima alasan, tanpa data pemberian akses atau tanda tangan',
    signatureRequired: 'Tanda tangan wajib diisi',
    noteHasPassword: 'Catatan tidak boleh memuat password, karena catatan tampil di chat tiket. Pemohon membukanya lewat "Lihat kredensial".',
    noForm: 'Belum ada form ber-TTD yang bisa dipakai. Pilih atau upload form ber-TTD dulu.',
    credentialsRequired: 'Username dan password wajib diisi',
    noteRequired: `Catatan wajib diisi (minimal ${FULFILL_NOTE_MIN} karakter)`,
    denied: 'Tidak berhak membuka kredensial ini',
    notReady: 'Kredensial belum tersedia',
} as const;

const ICT_SIGNER_ROLE = 'ICT';
/** Shorter ones could be part of an ordinary word. */
const PASSWORD_CHECK_MIN = 4;
const ISSUE_CORRECTION = 'Akses belum berfungsi';

/** How `eform_credentials.accessExpiresAt` holds a day: midnight WIB. */
const credentialEnd = (day: string | undefined): Date | null => (day ? new Date(`${day}T00:00:00+07:00`) : null);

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
        private readonly finals: FinalDocumentService,
        @Optional() private readonly userSignatures?: UserSignatureService,
        @Optional() private readonly hardware?: HardwareRequestCommandService,
    ) {}

    async fulfill(actor: FlowActor, ticketId: string, input: FulfillDto, request?: Request): Promise<FulfillResult> {
        // JSON null means "no end date", like ''; only a field left out keeps the date asked for.
        const dto: FulfillDto = input.accessExpiresAt === null ? { ...input, accessExpiresAt: '' } : input;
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

        const { ctx, publish, finished, paper } = await this.dataSource.transaction(async (manager) => {
            const loaded = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, loaded.ticket.siteId);
            if (!loaded.eform) throw new ConflictException(MESSAGES.notEform);
            const named = dto.uploadId !== undefined || dto.scanVersion !== undefined;
            const { ctx, signed } = named
                ? await signOpenStepsOnPaper({ reader: this.reader, stepper: this.stepper }, manager, loaded, actor.userId)
                : { ctx: loaded, signed: [] };
            const eform = ctx.eform!;
            if (eform.status !== EFormStatus.PENDING_ICT) throw new ConflictException(MESSAGES.notFulfilling);
            if (!sig && (named || eform.approvalMode !== 'PAPER_UPLOAD')) throw new BadRequestException(MESSAGES.signatureRequired);
            const dataError = accessDataError(eform.formType, dto, eform.formData?.sampaiTanggal);
            if (dataError) throw new BadRequestException(dataError);
            this.checkExpiry(eform, dto.accessExpiresAt);
            const paper = await paperOf(manager, ctx, dto);
            if (!paper && eform.approvalMode === 'PAPER_UPLOAD') throw new ConflictException(MESSAGES.noForm);
            // Whether the caller named the form or the newest one is taken: the rule is the same.
            if (paper && eform.formType === EFormType.EMAIL) await this.assertMailbox(manager, eform.id, dto);
            const paperEnd = paper ? await this.signedEnd(manager, eform, paper, dto) : signedEndOf(eform);

            const keptCredentials = await this.replaceAccess(manager, eform, actor, dto, sig?.signatureData ?? null);
            if (paper) await this.acceptPaper(manager, eform, paper, paperEnd!, actor);
            await manager.update(EFormRequest, { id: eform.id }, {
                status: paper ? EFormStatus.CONFIRMED : EFormStatus.AWAITING_CONFIRMATION,
                currentApproverId: null,
                ...(paper ? { resolvedAt: new Date() } : {}),
                formData: this.fulfilledFormData(eform.formData, dto, keptCredentials, paper && 'uploadId' in paper ? signedEndOf(eform) : paperEnd) as never,
            });
            const signature = sig ? { signatureSource: sig.source, savedForNext: sig.shouldSaveForNext } : {};
            const resolutionNote = dto.note?.trim() ? { resolutionNote: dto.note.trim() } : {};
            if (paper) {
                const input = this.finalInput(eform, paper, actor, dto, sig?.signatureData ?? null);
                await this.documents.bump(ctx.flow.id, 'FIN', `${PAPER_GRANT_LABEL} — ${actor.fullName}`, actor.userId, manager,
                    (fresh, version, m) => this.finals.build(fresh, version, input, m));
                // RESOLVED, not CLOSED: until the ticket closes by itself the requester can report the access does not work.
                const publish = await this.stepper.tellWithin(manager, ctx, {
                    actorId: actor.userId,
                    phase: 'FULFILLED',
                    target: TicketStatus.RESOLVED,
                    text: `Form valid & akses diberikan oleh ${actor.fullName}${signed.length ? `. TTD ${signed.join(' dan ')} dicatat dari form ber-TTD` : ''}`,
                    ...resolutionNote,
                    ...signature,
                });
                return { ctx, publish, finished: true, paper };
            }
            await this.documents.bump(ctx.flow.id, 'DIG', APP_GRANT_LABEL, actor.userId, manager);
            const finished = dto.complete ? await finishWithoutConfirmation(manager, { hardware: this.hardware!, documents: this.documents }, ctx, actor) : null;
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId,
                phase: 'FULFILLED',
                target: TicketStatus.RESOLVED,
                text: finished ? completedStepText('Akses diberikan') : `Akses diberikan — ${ctx.requesterName} diminta mencoba`,
                ...resolutionNote,
                ...signature,
            });
            return { ctx, publish, finished: Boolean(finished), paper: null };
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
                ...(paper ? { signedForm: paper, layout: dto.layout ?? 'AUTO' } : {}),
                ...(dto.paperEndDate !== undefined ? { paperEndDate: dto.paperEndDate } : {}),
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

    /** The end date on the chosen paper: the stored one, else what ICT reads on it. The access may not outlast it (Q21). */
    private async signedEnd(manager: EntityManager, eform: EFormRequest, paper: SignedFormPick, dto: FulfillDto): Promise<string> {
        const end = (await paperEndOf(manager, eform, paper)) ?? dto.paperEndDate;
        if (end === undefined) throw new BadRequestException(PERIOD_REFUSED.unknown);
        if (isLongerThanSigned(dto.accessExpiresAt ?? currentEndOf(eform), end)) throw new BadRequestException(PERIOD_REFUSED.longer(end));
        return end;
    }

    /**
     * Stores what IT gives now. After an issue it replaces the earlier access, except a password that stays valid. The
     * screen asks no access data for the other kinds: such an access keeps the credentials it had (returns true), with the new end.
     */
    private async replaceAccess(manager: EntityManager, eform: EFormRequest, actor: FlowActor, dto: FulfillDto, signatureData: string | null): Promise<boolean> {
        const keeps = dto.mode === 'NO_CREDENTIALS' && eform.formType !== EFormType.VPN
            && await manager.exists(EFormCredential, { where: { eformRequestId: eform.id } });
        const previous = dto.passwordKept ? await manager.findOne(EFormCredential, { where: { eformRequestId: eform.id } }) : null;
        if (keeps) await manager.update(EFormCredential, { eformRequestId: eform.id }, { accessExpiresAt: credentialEnd(dto.accessExpiresAt ?? currentEndOf(eform)) as never });
        else await manager.delete(EFormCredential, { eformRequestId: eform.id });
        await manager.delete(EFormSignature, { eformRequestId: eform.id, signerRole: ICT_SIGNER_ROLE });
        if (dto.mode === 'CREDENTIALS') await this.storeCredentials(manager, eform, actor, dto, previous);
        if (!signatureData) return keeps;
        await manager.save(EFormSignature, manager.create(EFormSignature, {
            eformRequestId: eform.id, signerId: actor.userId, signerName: actor.fullName, signatureData, how: 'digital', signerRole: ICT_SIGNER_ROLE,
        }));
        return keeps;
    }

    /**
     * "Berikan akses" for an e-mail account always leaves a username and first password to open (Q22). Only a correction
     * may keep the stored ones: without any there would be nothing for the requester to log in with.
     */
    private async assertMailbox(manager: EntityManager, eformRequestId: string, dto: FulfillDto): Promise<void> {
        if (dto.mode === 'CREDENTIALS' && !dto.passwordKept) return;
        const stored = await manager.findOne(EFormCredential, { where: { eformRequestId } });
        if (!stored?.encryptedPassword) throw new BadRequestException(ACCESS_DATA_ERROR.emailNeedsCredentials);
    }

    /** The upload the document is made from is the valid one, and keeps the end date that was on it. */
    private async acceptPaper(manager: EntityManager, eform: EFormRequest, paper: SignedFormPick, paperEnd: string, actor: FlowActor): Promise<void> {
        if (!('uploadId' in paper)) return;
        await manager.update(EFormSignedUpload, { eformRequestId: eform.id, id: Not(paper.uploadId), status: 'PENDING_REVIEW' }, { status: 'SUPERSEDED' });
        await manager.update(EFormSignedUpload, { id: paper.uploadId, eformRequestId: eform.id }, {
            status: 'VALIDATED', reviewedById: actor.userId, reviewedAt: new Date(), signedEndDate: paperEnd,
        });
    }

    private finalInput(eform: EFormRequest, source: SignedFormPick, actor: FlowActor, dto: FulfillDto, signature: string | null): FinalDocumentInput {
        return {
            source, signature,
            layout: dto.layout ?? 'AUTO', position: dto.position, paperQr: dto.paperQr,
            access: eform.formType === EFormType.VPN
                ? { server: dto.server ?? '', username: dto.username ?? '', password: dto.password ?? '', passwordKept: Boolean(dto.passwordKept) }
                : null,
            grantedBy: actor.fullName, accessEnd: dto.accessExpiresAt ?? currentEndOf(eform), statedPaperEnd: dto.paperEndDate,
            correctionReason: eform.formData?.[ACCESS_ISSUE_KEY] ? ISSUE_CORRECTION : undefined,
        };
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

            // An access given earlier still works: its credentials, signature and final document stay, and the closing says so.
            const kept = await keptAccessMarks(manager, ctx.flow.id, eform);
            const keepsAccess = kept !== null;
            const label = keepsAccess ? CLOSED_KEEPING_ACCESS_LABEL : CLOSED_WITHOUT_ACCESS_LABEL;
            // Preserve submitted answers, not fulfillment metadata from an earlier attempt.
            const { fulfillmentNotes, fulfilledAccountName, fulfilledWithoutCredentials, resolvedWithoutRequester, [ACCESS_ISSUE_KEY]: _issue, [GIVEN_END_KEY]: _given, ...answers } = eform.formData ?? {};
            if (!keepsAccess) {
                await manager.delete(EFormCredential, { eformRequestId: eform.id });
                await manager.delete(EFormSignature, { eformRequestId: eform.id, signerRole: ICT_SIGNER_ROLE });
            }
            await manager.update(EFormRequest, { id: eform.id }, {
                status: EFormStatus.CANCELLED, resolvedAt: new Date(), currentApproverId: null,
                formData: { ...answers, administrativeClosureReason: note, ...(kept ?? {}) } as never,
            });
            await this.documents.bump(ctx.flow.id, 'FIN', label, actor.userId, manager);
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId, phase: 'CLOSED_WITHOUT_ACCESS', target: TicketStatus.CLOSED,
                reason: note, text: `${label}: ${note}`,
            });
            return { ctx, publish, label, keepsAccess };
        });
        if (closure) {
            const { ctx, publish, label, keepsAccess } = closure;
            this.audit.logAsync({
                userId: actor.userId, action: AuditAction.EFORM_CLOSED_WITHOUT_ACCESS,
                entityType: 'EFormRequest', entityId: ctx.eform!.id, description: label,
                newValue: { ticketId, reason: note, accessKept: keepsAccess }, request,
            });
            await publish();
            await this.notifier.tellRequester(ctx, label, `${ctx.ticket.ticketNumber}: ${note}`);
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

        if (eform.status === EFormStatus.CANCELLED && eform.formData?.administrativeClosureReason && !eform.formData[ACCESS_KEPT_KEY]) {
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
        if ((dto.password?.length ?? 0) >= PASSWORD_CHECK_MIN && dto.note?.includes(dto.password!)) throw new BadRequestException(MESSAGES.noteHasPassword);
        // With a signed form the document itself says what was given; without one the note has to.
        const hasForm = dto.uploadId !== undefined || dto.scanVersion !== undefined;
        if (((dto.mode === 'NO_CREDENTIALS' && !hasForm) || dto.withoutRequester) && (dto.note?.trim().length ?? 0) < FULFILL_NOTE_MIN) {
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
        // Left out keeps the date asked for: an old VPN request may have none, or one beyond 12 months (never permanent).
        if (accessExpiresAt === undefined) {
            const kept = eform.formType === EFormType.VPN ? vpnPeriodError(eform) : null;
            if (kept) throw new BadRequestException(kept);
            return;
        }
        const today = localDateKey(new Date(), DEFAULT_TIMEZONE);
        if (accessExpiresAt && accessExpiresAt < today) {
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
        const accessExpiresAt = credentialEnd(expiryStr);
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

    /**
     * The legacy keys the e-form pages and the PDF read; earlier values of a retried fulfilment are dropped. `signedEnd` is
     * kept because the date below replaces the one that was signed for; null (older grants) stays unknown.
     */
    private fulfilledFormData(current: Record<string, unknown> | null, dto: FulfillDto, keptCredentials: boolean, signedEnd: string | null): Record<string, unknown> {
        const { fulfillmentNotes: _notes, fulfilledAccountName: _account, resolvedWithoutRequester: _wr, [ACCESS_ISSUE_KEY]: _issue, [GIVEN_END_KEY]: _given, ...rest } = current ?? {};
        const withoutCredentials = dto.mode === 'NO_CREDENTIALS' && !keptCredentials;
        const trimmedNote = dto.note?.trim();
        return {
            ...rest,
            ...(signedEnd === null ? {} : { [SIGNED_END_KEY]: signedEnd }),
            ...(dto.accessExpiresAt !== undefined ? { sampaiTanggal: dto.accessExpiresAt || '' } : {}),
            ...(dto.mode === 'NO_CREDENTIALS' && trimmedNote ? { fulfillmentNotes: trimmedNote } : {}),
            ...(dto.accountName ? { fulfilledAccountName: dto.accountName } : {}),
            fulfilledWithoutCredentials: withoutCredentials,
        };
    }
}

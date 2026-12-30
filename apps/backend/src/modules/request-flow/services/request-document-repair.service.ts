import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { EFormCredentialService } from '../../eform-request/eform-credential.service';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormType } from '../../eform-request/entities/eform-request.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { UserSignatureService } from '../../users/user-signature.service';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { ACCESS_DATA_ERROR, accessDataError } from '../domain/access-data';
import { ictNoteOf } from '../domain/ict-note';
import { REPAIR_LABEL, REPAIR_REFUSED, repairRefusal } from '../domain/document-repair';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { needsNoSignedForm } from '../domain/signer-policy';
import { currentEndOf, SIGNED_END_KEY, signedEndOf } from '../domain/signed-period';
import { REPAIR_REASON_MIN, type RepairDocumentDto } from '../dto/repair-document.dto';
import { acceptPaper, assertAccessEnd, credentialEnd, mentionsPassword, passwordInForce, replaceIctSignature, sealedLogin, signedEndFor } from './access-writer';
import { FinalDocumentService } from './final-document.service';
import { grantedDayOf } from './granted-day';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';
import type { SignedFormPick } from './signed-form-pick';

const MESSAGES = {
    badTicketId: 'ID tiket tidak valid',
    notEform: 'Permintaan ini bukan pengajuan akses',
    noForm: 'Pilih form ber-TTD dulu',
    signatureRequired: 'Tanda tangan wajib diisi',
    reasonShort: `Alasan perbaikan minimal ${REPAIR_REASON_MIN} karakter`,
    reasonHasPassword: 'Alasan perbaikan tidak boleh memuat password. Alasan ini dibaca di chat dan riwayat.',
    noteHasPassword: 'Catatan ICT di kartu Akses memuat password ini. Pakai password lain.',
    loginRequired: 'Username dan password wajib diisi',
    noLogin: 'Username dan Password hanya untuk akses VPN dan Email, IP Server hanya untuk VPN',
    changedMeanwhile: 'Dokumen ini baru saja diperbarui. Muat ulang tiket, lalu periksa versi terbarunya.',
} as const;

export interface RepairResult { version: number }

/**
 * "Perbaiki dokumen": ICT replaces the signed form or the access data of a document that is already final, also on a
 * closed ticket. The result is a new final version; the earlier ones stay as they were, and so do the ticket's and the
 * request's status and who gave the access when.
 */
@Injectable()
export class RequestDocumentRepairService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly credentialCrypto: EFormCredentialService,
        private readonly documents: RequestDocumentService,
        private readonly finals: FinalDocumentService,
        private readonly stepper: RequestFlowStepper,
        private readonly notifier: RequestFlowNotifier,
        private readonly audit: AuditService,
        @Optional() private readonly userSignatures?: UserSignatureService,
    ) {}

    async repair(actor: FlowActor, ticketId: string, input: RepairDocumentDto, request?: Request): Promise<RepairResult> {
        // JSON null means "no end date", like ''; only a field left out keeps the date in force.
        const dto = input.accessExpiresAt === null ? { ...input, accessExpiresAt: '' } : input;
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(REPAIR_REFUSED.DENIED);
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const reason = dto.reason?.trim() ?? '';
        if (reason.length < REPAIR_REASON_MIN) throw new BadRequestException(MESSAGES.reasonShort);
        if (mentionsPassword(reason, dto.password)) throw new BadRequestException(MESSAGES.reasonHasPassword);
        const paper = dto.systemForm ? null : pickOf(dto);
        if (!dto.signatureData && !dto.useSavedSignature) throw new BadRequestException(MESSAGES.signatureRequired);
        const sig = await prepareSigningSnapshot(this.userSignatures, {
            userId: actor.userId, signatureData: dto.signatureData, useSavedSignature: dto.useSavedSignature, signatureSource: dto.signatureSource, saveForNext: dto.saveForNext,
        });

        const { ctx, publish, version, before, after } = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            const eform = ctx.eform;
            if (!eform) throw new ConflictException(MESSAGES.notEform);
            const refusal = repairRefusal(eform, true, localDateKey(new Date(), DEFAULT_TIMEZONE));
            if (refusal) throw new ConflictException(REPAIR_REFUSED[refusal]);
            if (ctx.flow.documentVersion !== dto.replacesVersion) throw new ConflictException(MESSAGES.changedMeanwhile);
            if (!paper && !needsNoSignedForm(ctx.flow)) throw new ConflictException(MESSAGES.noForm);
            this.checkAccess(eform, dto);
            const note = ictNoteOf(eform);
            if (note && givesLogin(dto) && mentionsPassword(note, await passwordInForce(manager, this.credentialCrypto, eform.id, dto.password))) {
                throw new BadRequestException(MESSAGES.noteHasPassword);
            }
            const paperEnd = await signedEndFor(manager, eform, paper, dto);

            const before = currentEndOf(eform);
            const after = dto.accessExpiresAt ?? before;
            const grantedOn = await grantedDayOf(manager, ctx);
            // A final from before the copies were stored is drawn from the answers: keep it before they change.
            await this.documents.keepCurrent(ctx, manager);
            const hasCredentials = await this.correctCredentials(manager, eform, actor, dto, after, grantedOn);
            await replaceIctSignature(manager, eform.id, actor, sig.signatureData);
            await acceptPaper(manager, eform, paper, paperEnd, actor);
            const signedEnd = paper && 'uploadId' in paper ? signedEndOf(eform) : paperEnd;
            await manager.update(EFormRequest, { id: eform.id }, {
                formData: {
                    ...(eform.formData ?? {}),
                    ...(signedEnd === null ? {} : { [SIGNED_END_KEY]: signedEnd }),
                    sampaiTanggal: after,
                    fulfilledWithoutCredentials: !hasCredentials,
                } as never,
            });
            const version = await this.documents.bump(ctx.flow.id, 'FIN', `${REPAIR_LABEL} — ${actor.fullName}`, actor.userId, manager, (fresh, next, m) =>
                this.finals.build(fresh, next, {
                    source: paper, layout: dto.layout ?? 'AUTO', position: dto.position, paperQr: dto.paperQr, signature: sig.signatureData,
                    access: eform.formType === EFormType.VPN
                        ? { server: dto.server ?? '', username: dto.username ?? '', password: dto.password ?? '', passwordKept: Boolean(dto.passwordKept) }
                        : null,
                    grantedBy: actor.fullName, grantedOn, accessEnd: after, statedPaperEnd: dto.paperEndDate, correctionReason: reason,
                }, m));
            // No target: the ticket keeps its status, whether it is RESOLVED or CLOSED.
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId, phase: 'DOCUMENT_REPAIRED', reason, text: `Dokumen final diperbaiki oleh ${actor.fullName} (v${version}): ${reason}`,
            });
            return { ctx, publish, version, before, after };
        });

        const savedForNext = await persistSavedSignatureAfterCommit(this.userSignatures, {
            userId: actor.userId, signatureData: sig.signatureData, shouldSaveForNext: sig.shouldSaveForNext, request,
        });
        this.audit.logAsync({
            userId: actor.userId, action: AuditAction.EFORM_DOCUMENT_REPAIRED, entityType: 'EFormRequest', entityId: ctx.eform!.id,
            description: `Corrected the final E-Form document (v${version})`,
            oldValue: { version: ctx.flow.documentVersion, accessExpiresAt: before },
            newValue: {
                ticketId, version, reason, accessExpiresAt: after, signedForm: paper ?? 'SYSTEM', layout: dto.layout ?? 'AUTO', passwordKept: Boolean(dto.passwordKept),
                ...(dto.paperEndDate !== undefined ? { paperEndDate: dto.paperEndDate } : {}),
                signatureSource: sig.source, savedForNext: Boolean(sig.shouldSaveForNext && savedForNext),
            },
            request,
        });
        await publish();
        await this.notifier.tellRequester(ctx, 'Dokumen akses diperbarui', `Dokumen akses Anda (${ctx.ticket.ticketNumber}) diperbaiki ICT, sekarang v${version}. Alasan: ${reason}`);
        return { version };
    }

    private checkAccess(eform: EFormRequest, dto: RepairDocumentDto): void {
        const vpn = eform.formType === EFormType.VPN;
        const mayLogin = vpn || eform.formType === EFormType.EMAIL;
        if ((!vpn && dto.server) || (!mayLogin && givesLogin(dto))) throw new BadRequestException(MESSAGES.noLogin);
        const problem = accessDataError(eform.formType, { ...dto, mode: vpn ? 'CREDENTIALS' : 'NO_CREDENTIALS' }, currentEndOf(eform));
        if (problem) throw new BadRequestException(problem);
        if ((vpn || givesLogin(dto)) && (!dto.username?.trim() || (!dto.password && !dto.passwordKept))) throw new BadRequestException(MESSAGES.loginRequired);
        assertAccessEnd(eform, dto.accessExpiresAt);
    }

    /** Corrects the stored login in place: its note, who made it and when stay. Returns whether the access has a login. */
    private async correctCredentials(
        manager: EntityManager, eform: EFormRequest, actor: FlowActor, dto: RepairDocumentDto, end: string, grantedOn: string,
    ): Promise<boolean> {
        const row = await manager.findOne(EFormCredential, { where: { eformRequestId: eform.id } });
        const accessExpiresAt = credentialEnd(end) as never;
        // An e-mail account's login is corrected here too, but never printed (Q22). Left out, whatever is stored stays.
        if (eform.formType !== EFormType.VPN && !givesLogin(dto)) {
            if (row) await manager.update(EFormCredential, { id: row.id }, { accessExpiresAt });
            return Boolean(row);
        }
        if (eform.formType === EFormType.EMAIL && dto.passwordKept && !row?.encryptedPassword) throw new BadRequestException(ACCESS_DATA_ERROR.emailNeedsCredentials);
        const login = sealedLogin(this.credentialCrypto, eform.formType, dto, row);
        if (row) await manager.update(EFormCredential, { id: row.id }, { ...login, accessExpiresAt });
        // Older tickets were finished without storing the login.
        else await manager.save(EFormCredential, manager.create(EFormCredential, {
            eformRequestId: eform.id, ...login, notes: '', provisionedById: actor.userId, accessCreatedAt: credentialEnd(grantedOn)!, accessExpiresAt,
        }));
        return true;
    }
}

const givesLogin = (dto: Pick<RepairDocumentDto, 'username' | 'password' | 'passwordKept'>): boolean => Boolean(dto.username || dto.password || dto.passwordKept);

function pickOf(dto: Pick<RepairDocumentDto, 'uploadId' | 'scanVersion'>): SignedFormPick {
    if (dto.uploadId) return { uploadId: dto.uploadId };
    if (dto.scanVersion !== undefined) return { scanVersion: dto.scanVersion };
    throw new BadRequestException(MESSAGES.noForm);
}

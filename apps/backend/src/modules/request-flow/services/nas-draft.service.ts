import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { nextDocumentNumber } from '../../eform-request/eform-document-number';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { NotificationCenterService } from '../../notifications/notification-center.service';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { UserSignatureService } from '../../users/user-signature.service';
import { DELEGATION_MESSAGES, NAS_HANDOVER } from '../domain/eform-delegation';
import type { SubmitNasDraftDto } from '../dto/submit-nas-draft.dto';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';

export interface SubmitNasDraftResult {
    status: EFormStatus.PENDING_REVIEW;
    documentNumber: string;
    version: number;
}

const MESSAGES = {
    badTicketId: 'ID tiket tidak valid',
    notNas: 'Permintaan ini bukan draf Synology NAS',
    onlyRequester: 'Hanya pemohon yang dapat memeriksa, menandatangani, dan mengirim draf Synology NAS ini',
    notSubmittable: 'Draf Synology NAS ini sudah dikirim, dibatalkan, atau bukan draf serah-terima',
    ticketEnded: 'Tiket ini sudah selesai atau dibatalkan, draf tidak dapat dikirim',
    changed: 'Isian draf baru saja diubah. Periksa kembali isian terbaru sebelum menandatangani',
    termsRequired: 'Setujui syarat penggunaan',
} as const;

const ENDED_TICKET: readonly TicketStatus[] = [TicketStatus.RESOLVED, TicketStatus.CLOSED, TicketStatus.CANCELLED];

/**
 * Handles requester sign-off and submission of a delegated Synology NAS draft prepared by Admin/OPS Support.
 * After submission the request enters normal `PENDING_REVIEW` flow (same as a self-filed Synology NAS request).
 */
@Injectable()
export class NasDraftService {
    private readonly logger = new Logger(NasDraftService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly documents: RequestDocumentService,
        private readonly stepper: RequestFlowStepper,
        private readonly notifier: RequestFlowNotifier,
        private readonly tickets: TicketCreateService,
        @Optional() private readonly notifications?: NotificationCenterService,
        @Optional() private readonly userSignatures?: UserSignatureService,
    ) {}

    async submit(actor: FlowActor, ticketId: string, dto: SubmitNasDraftDto, request?: Request): Promise<SubmitNasDraftResult> {
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        // Check requester ownership BEFORE reading saved signatures or mutating state so non-requesters always get 403.
        const initial = await this.reader.load(ticketId);
        this.assertSubmittableDraft(actor, initial);
        if (!NAS_HANDOVER.enabled) throw new BadRequestException(DELEGATION_MESSAGES.nasDraftClosed);
        if (!dto.termsAccepted) throw new BadRequestException(MESSAGES.termsRequired);

        const sig = await prepareSigningSnapshot(this.userSignatures, {
            userId: actor.userId,
            signatureData: dto.signatureData,
            useSavedSignature: dto.useSavedSignature,
            signatureSource: dto.signatureSource,
            saveForNext: dto.saveForNext,
        });

        const { ctx, documentNumber, version, publish } = await this.dataSource.transaction(async (manager) => {
            const locked = await this.reader.load(ticketId, manager, true);
            this.assertSubmittableDraft(actor, locked);
            if (locked.flow.documentVersion !== dto.documentVersion) throw new ConflictException(MESSAGES.changed);
            const eform = locked.eform!;
            const nextNo = eform.documentNumber ?? await nextDocumentNumber(manager, EFormType.SYNOLOGY_NAS);
            const submittedAt = new Date();
            await manager.update(EFormRequest, { id: eform.id }, {
                status: EFormStatus.PENDING_REVIEW,
                termsAccepted: true,
                documentNumber: nextNo,
                submittedAt,
            });
            await manager.save(EFormSignature, manager.create(EFormSignature, {
                eformRequestId: eform.id,
                signerId: actor.userId,
                signerName: locked.requesterName,
                signatureData: sig.signatureData,
                signerRole: 'REQUESTER',
                how: 'digital',
            }));
            const ver = await this.documents.bump(
                locked.flow.id,
                'DIG',
                'Diperiksa, ditandatangani & dikirim pemohon',
                actor.userId,
                manager,
            );
            const pub = await this.stepper.tellWithin(manager, locked, {
                actorId: actor.userId,
                phase: 'SUBMITTED',
                text: `${locked.requesterName} memeriksa, menandatangani, dan mengirim pengajuan Synology NAS`,
                signatureSource: sig.source,
                savedForNext: sig.shouldSaveForNext,
            });
            return { ctx: locked, documentNumber: nextNo, version: ver, publish: pub };
        });

        await persistSavedSignatureAfterCommit(this.userSignatures, {
            userId: actor.userId,
            signatureData: sig.signatureData,
            shouldSaveForNext: sig.shouldSaveForNext,
            request,
        });
        this.notifications?.emitActionItemsRefresh?.(ctx.requesterId, 'EFORM', ctx.eform!.id);
        await publish();
        // Routing was held back while this was a draft; it tells the team or the new PIC. A PIC set meanwhile is told here.
        await this.tickets.releaseDeferred(ticketId).catch((err: Error) => this.logger.error(`Routing submitted NAS ticket ${ticketId} failed: ${err.message}`));
        if (ctx.ticket.assignedToId) await this.notifier.tellIctOnNasSubmitted(ctx, actor.userId);
        return { status: EFormStatus.PENDING_REVIEW, documentNumber, version };
    }

    private assertSubmittableDraft(actor: FlowActor, ctx: FlowContext): void {
        if (actor.userId !== ctx.requesterId) {
            throw new ForbiddenException(MESSAGES.onlyRequester);
        }
        if (!ctx.eform || ctx.eform.formType !== EFormType.SYNOLOGY_NAS) {
            throw new ConflictException(MESSAGES.notNas);
        }
        if (ctx.eform.status !== EFormStatus.DRAFT || !ctx.eform.proposedById) {
            throw new ConflictException(MESSAGES.notSubmittable);
        }
        if (ENDED_TICKET.includes(ctx.ticket.status)) throw new ConflictException(MESSAGES.ticketEnded);
    }
}

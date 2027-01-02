import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { EntityManager, Repository } from 'typeorm';
import type { AuthenticatedUser } from '../../auth/application/auth-user.types';
import { EFormRequestService } from '../../eform-request/eform-request.service';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { eformCode } from '../../eform-request/ticket-link/eform-ticket.util';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { Ticket, TicketPriority } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { TicketSignatureSource, TicketSystemEvent } from '../../ticketing/utils/ticket-activity.util';
import { User } from '../../users/entities/user.entity';
import { UserSignatureService } from '../../users/user-signature.service';
import { KADIV_VPN_ONLY_MESSAGE, resolveApprovers, type ResolvedApprovers } from './approver-pick.resolver';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';
import { SIGNED_END_KEY } from '../domain/signed-period';
import { periodError } from '../domain/eform-period';
import { RequestKind, ticketTypeOf } from '../domain/request-kind';
import {
    requiredSigners, routeOfSigners, SIGNER_PROFILE_FIELDS, signerPolicyOf, VPN_2027_RULE_VERSION,
    type RequiredSigners, type SignerPolicy, type SignerRuleVersion,
} from '../domain/signer-policy';
import { CreateEformTicketDto } from '../dto/create-eform-ticket.dto';
import { CreateHardwareTicketDto, HardwareTicketItemDto } from '../dto/create-hardware-ticket.dto';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { DELEGATION_MESSAGES, resolveTargetRequester, toRequesterSummary, type TargetRequesterSummary } from '../domain/eform-delegation';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlow } from '../entities/request-flow.entity';

export interface CreatedRequestTicket { ticketId: string; ticketNumber: string }

const FIRST_REVISION = { version: 1, kind: 'GEN', label: 'Dibuat dari pengajuan · TTD pemohon' } as const;
const RECIPIENT_SEPARATOR = ', ';
const KIND_LABEL: Record<RequestKind, string> = { HARDWARE: 'Hardware Request', EFORM: 'E-Form Request' };

/** Ticket title per access kind, as the form names them. */
const EFORM_TITLE: Record<EFormType, string> = {
    [EFormType.VPN]: 'Akses VPN',
    [EFormType.WEBSITE]: 'Akses Website',
    [EFormType.NETWORK]: 'Akses Network',
    [EFormType.FLASHDISK]: 'Akses Flashdisk',
    [EFormType.EMAIL]: 'Akses Email',
    [EFormType.SYNOLOGY_NAS]: 'Akses Synology NAS',
};

const EFORM_CATEGORY_SUFFIX: Record<EFormType, string> = {
    [EFormType.VPN]: 'VPN',
    [EFormType.WEBSITE]: 'Website',
    [EFormType.NETWORK]: 'Network',
    [EFormType.FLASHDISK]: 'Flashdisk',
    [EFormType.EMAIL]: 'Email',
    [EFormType.SYNOLOGY_NAS]: 'Synology NAS',
};

const MESSAGES = {
    managerSelf: 'Atasan tidak boleh pemohon sendiri',
    managerInactive: 'Atasan yang dipilih tidak ditemukan atau tidak aktif',
    termsRequired: 'Setujui syarat penggunaan',
} as const;

/**
 * Hardware and e-form requests filed from the unified "Buat Tiket" form. Each becomes one IT ticket typed by kind, in
 * one transaction: ticket -> request detail (linked by `sourceTicketId`) -> `request_flows` row (route decided later
 * by IT) -> document revision v1 -> the ticket's first system message. Nothing notifies an approver here.
 */
@Injectable()
export class RequestFlowService {
    constructor(
        private readonly tickets: TicketCreateService,
        private readonly hardware: HardwareRequestCommandService,
        private readonly eforms: EFormRequestService,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @Optional() private readonly userSignatures?: UserSignatureService,
        @Optional() private readonly notifier?: RequestFlowNotifier,
    ) {}

    async createHardware(actor: AuthenticatedUser, dto: CreateHardwareTicketDto, request?: Request): Promise<CreatedRequestTicket> {
        await this.assertProposedManager(actor.userId, dto.managerId);
        const sig = await prepareSigningSnapshot(this.userSignatures, {
            userId: actor.userId,
            signatureData: dto.signatureData,
            useSavedSignature: dto.useSavedSignature,
            signatureSource: dto.signatureSource,
            saveForNext: dto.saveForNext,
        });
        const ticket = await this.tickets.createTicketWithin(actor.userId, {
            title: dto.title,
            description: dto.justification,
            priority: TicketPriority.MEDIUM,
            ticketType: ticketTypeOf('HARDWARE'),
        }, async (manager, saved, requester) => {
            const draft = await this.hardware.createDraftWith(manager, actor.userId, actor.siteId, actor.role, {
                recipientName: dto.recipients.join(RECIPIENT_SEPARATOR),
                division: dto.division,
                // Stored as given: the source (budget / stock) is IT's decision at review, not a prefix.
                justification: dto.justification,
                items: dto.items.map(toDraftItem),
            }, { sourceTicketId: saved.id, requesterSignature: sig.signatureData });
            await this.hardware.submitWith(manager, actor.userId, draft.id, { allowDirectInstallation: false });
            await this.openFlow(manager, saved, requester, {
                kind: 'HARDWARE',
                hardwareRequestId: draft.id,
                managerId: dto.managerId,
                signatureSource: sig.source,
                savedForNext: sig.shouldSaveForNext,
            });
        });
        await persistSavedSignatureAfterCommit(this.userSignatures, {
            userId: actor.userId,
            signatureData: sig.signatureData,
            shouldSaveForNext: sig.shouldSaveForNext,
            request,
        });
        return { ticketId: ticket.id, ticketNumber: ticket.ticketNumber };
    }

    /** Which signers the form has to ask this requester (or selected target for Admin/OPS) for; `createEform` applies the same rule again. */
    async signerPolicy(actor: Pick<AuthenticatedUser, 'userId' | 'role'>, requesterId?: string): Promise<{
        policy: SignerPolicy;
        vpnRuleVersion: SignerRuleVersion;
        vpnRequired: RequiredSigners;
        slotMapping: { manager: 'Kadep'; kadiv: 'Kadiv'; gm: 'GM' };
        requester?: TargetRequesterSummary;
    }> {
        const target = await resolveTargetRequester(actor, requesterId, this.userRepo);
        const profile = target.isDelegated
            ? target.requester
            : await this.userRepo.findOne({ where: { id: actor.userId }, select: ['id', ...SIGNER_PROFILE_FIELDS] });
        const policy = signerPolicyOf(profile);
        return {
            policy,
            vpnRuleVersion: VPN_2027_RULE_VERSION,
            vpnRequired: requiredSigners(policy, EFormType.VPN, VPN_2027_RULE_VERSION),
            slotMapping: { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' },
            ...(target.isDelegated ? { requester: toRequesterSummary(target.requester) } : {}),
        };
    }

    async createEform(actor: AuthenticatedUser, dto: CreateEformTicketDto, request?: Request): Promise<CreatedRequestTicket> {
        const target = await resolveTargetRequester(actor, dto.requesterId, this.userRepo);
        const isDelegated = target.isDelegated;
        const isDelegatedNasDraft = isDelegated && dto.formType === EFormType.SYNOLOGY_NAS;
        if (isDelegated && dto.useAppApproval === true && dto.formType !== EFormType.VPN) {
            throw new BadRequestException(DELEGATION_MESSAGES.inAppDeferred);
        }
        if (!isDelegatedNasDraft && !dto.termsAccepted) throw new BadRequestException(MESSAGES.termsRequired);
        const invalidPeriod = periodError(dto.formType, dto.startDate, dto.endDate);
        if (invalidPeriod) throw new BadRequestException(invalidPeriod);

        const isVpn = dto.formType === EFormType.VPN;
        if (!isVpn && dto.kadiv) throw new BadRequestException(KADIV_VPN_ONLY_MESSAGE);
        // Every new VPN filed via POST /request-flow/eform always uses VPN_2027 PAPER_UPLOAD (ignore legacy toggles/fields).
        const signerRuleVersion: SignerRuleVersion | null = isVpn ? VPN_2027_RULE_VERSION : null;
        const isLegacyFlow = isDelegatedNasDraft || (!isDelegated && !isVpn && (dto.useAppApproval === true || dto.formType === EFormType.SYNOLOGY_NAS));
        if (!isDelegated && isLegacyFlow && !dto.signatureData && !dto.useSavedSignature) {
            throw new BadRequestException('Tanda tangan wajib diisi');
        }
        const approvalMode = isLegacyFlow ? 'IN_APP' as const : 'PAPER_UPLOAD' as const;
        // Every type but Synology NAS names its signers up front: registered users of any site or typed by hand.
        const needsSigners = dto.formType !== EFormType.SYNOLOGY_NAS;
        const requesterRow = isDelegated
            ? target.requester
            : needsSigners
                ? await this.userRepo.findOne({ where: { id: actor.userId }, select: ['id', 'fullName', 'siteId', ...SIGNER_PROFILE_FIELDS] })
                : null;
        const requesterId = isDelegated ? target.requester.id : actor.userId;
        const requesterName = isDelegated ? target.requester.fullName : (requesterRow?.fullName ?? actor.fullName);
        const requesterSiteId = isDelegated ? (target.requester.siteId ?? null) : (requesterRow?.siteId ?? actor.siteId ?? null);
        // Approval in the app always runs both steps; the form no longer offers it.
        const policy: SignerPolicy = isLegacyFlow ? 'STANDARD' : signerPolicyOf(requesterRow);
        const approvers = needsSigners
            ? await resolveApprovers(
                this.userRepo,
                { id: requesterId, fullName: requesterName, siteId: requesterSiteId },
                dto.formType,
                { manager: dto.manager, kadiv: dto.kadiv, gm: dto.gm },
                requiredSigners(policy, dto.formType, signerRuleVersion),
                signerRuleVersion,
            )
            : null;
        if (!needsSigners && isLegacyFlow && !isDelegatedNasDraft) await this.assertProposedManager(requesterId, dto.managerId);

        // When filing for another user, NEVER read, attach, or save the creator's signature as REQUESTER.
        const wantsSignature = !isDelegated && (isLegacyFlow || Boolean(dto.signatureData || dto.useSavedSignature));
        const sig = wantsSignature
            ? await prepareSigningSnapshot(this.userSignatures, {
                userId: actor.userId,
                signatureData: dto.signatureData,
                useSavedSignature: dto.useSavedSignature,
                signatureSource: dto.signatureSource,
                saveForNext: dto.saveForNext,
            })
            : null;

        const {
            requesterId: _rid, startDate, endDate, useSavedSignature: _u, signatureSource: _s, saveForNext: _n,
            useAppApproval: _a, manager: _m, kadiv: _k, gm: _g, signatureData: _sigData, ...reqPayload
        } = dto;
        // Same keys the e-form pages, PDF and expiry reminders read; an empty end date means permanent.
        const { [SIGNED_END_KEY]: _notAnAnswer, ...answers } = dto.formData ?? {};
        const formData = { ...answers, dariTanggal: startDate, sampaiTanggal: endDate ?? '' };
        const title = EFORM_TITLE[dto.formType];
        const category = `E-Form/${EFORM_CATEGORY_SUFFIX[dto.formType]}`;
        const withoutSignedForm = approvers ? !approvers.manager && !approvers.kadiv && !approvers.gm : false;
        let createdEformId = '';
        const ticketDto = {
            title,
            // The ticket is read by more people than a draft may be: it gets the reason once the requester submits.
            description: (isDelegatedNasDraft ? '' : String(dto.formData?.alasan ?? '').trim()) || title,
            category,
            priority: TicketPriority.MEDIUM,
            ticketType: ticketTypeOf('EFORM'),
            ...(isDelegated ? { requesterId: target.requester.id } : {}),
        };
        const fill = async (manager: EntityManager, saved: Ticket, requester: User) => {
            const eform = isDelegatedNasDraft
                ? await this.eforms.createForTicket(
                    manager,
                    requester.id,
                    requester.fullName,
                    {
                        ...reqPayload,
                        requesterName: requester.fullName,
                        managerId: undefined,
                        signatureData: undefined,
                        termsAccepted: false,
                        approvalMode: 'IN_APP',
                        requiresGm: false,
                        formData,
                    },
                    saved.id,
                    null,
                    { draft: true, proposedById: actor.userId },
                )
                : await this.eforms.createForTicket(
                    manager,
                    requester.id,
                    requester.fullName,
                    {
                        ...reqPayload,
                        requesterName: isDelegated ? requester.fullName : reqPayload.requesterName,
                        managerId: approvers?.manager?.userId ?? (needsSigners ? undefined : dto.managerId),
                        signatureData: sig?.signatureData,
                        approvalMode,
                        ...(approvers ? { requiresGm: Boolean(approvers.gm), withoutSignedForm } : {}),
                        formData,
                    },
                    saved.id,
                    approvers?.gm?.userId ?? null,
                );
            createdEformId = eform.id;
            await this.openFlow(manager, saved, requester, {
                kind: 'EFORM',
                eformRequestId: eform.id,
                formType: dto.formType,
                approvalMode,
                managerId: isDelegatedNasDraft ? undefined : (approvers?.manager?.userId ?? (needsSigners ? undefined : dto.managerId)),
                approvers,
                route: approvers ? routeOfSigners(approvers) : 'NONE',
                signerPolicy: approvers ? policy : null,
                signerRuleVersion,
                signatureSource: sig?.source,
                savedForNext: sig?.shouldSaveForNext,
                creator: isDelegated ? { id: actor.userId, fullName: actor.fullName } : undefined,
                nasDraft: isDelegatedNasDraft,
            });
        };
        const ticket = isDelegatedNasDraft
            ? await this.tickets.createTicketWithin(actor.userId, ticketDto, fill, { deferRouting: true })
            : await this.tickets.createTicketWithin(actor.userId, ticketDto, fill);
        if (sig) {
            await persistSavedSignatureAfterCommit(this.userSignatures, {
                userId: actor.userId,
                signatureData: sig.signatureData,
                shouldSaveForNext: sig.shouldSaveForNext,
                request,
            });
        }
        if (isDelegatedNasDraft) {
            await this.notifier?.tellNasDraftReady({
                ticketId: ticket.id,
                ticketNumber: ticket.ticketNumber,
                eformRequestId: createdEformId,
                requesterId: target.requester.id,
                requesterRole: target.requester.role,
                creatorName: actor.fullName,
            });
        } else if (isDelegated) {
            await this.notifier?.tellCreatedOnBehalf({
                ticketId: ticket.id,
                ticketNumber: ticket.ticketNumber,
                title,
                requesterId: target.requester.id,
                requesterRole: target.requester.role,
                creatorName: actor.fullName,
                needsSignedForm: !withoutSignedForm,
            });
        }
        return { ticketId: ticket.id, ticketNumber: ticket.ticketNumber };
    }

    /** The manager the requester proposes must be someone else who can still sign. */
    private async assertProposedManager(requesterId: string, managerId?: string): Promise<void> {
        if (!managerId) return;
        if (managerId === requesterId) throw new BadRequestException(MESSAGES.managerSelf);
        const exists = await this.userRepo.exists({ where: { id: managerId, isActive: true } });
        if (!exists) throw new BadRequestException(MESSAGES.managerInactive);
    }

    private async openFlow(
        manager: EntityManager,
        ticket: Ticket,
        requester: User,
        flow: {
            kind: RequestKind;
            hardwareRequestId?: string;
            eformRequestId?: string;
            formType?: EFormType;
            approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
            route?: 'NONE' | 'MANAGER' | 'MANAGER_GM' | null;
            managerId?: string;
            approvers?: ResolvedApprovers | null;
            signerPolicy?: SignerPolicy | null;
            signerRuleVersion?: SignerRuleVersion | null;
            signatureSource?: TicketSignatureSource;
            savedForNext?: boolean;
            creator?: { id: string; fullName: string };
            nasDraft?: boolean;
        },
    ): Promise<void> {
        const saved = await manager.save(RequestFlow, manager.create(RequestFlow, {
            ticketId: ticket.id,
            kind: flow.kind,
            hardwareRequestId: flow.hardwareRequestId ?? null,
            eformRequestId: flow.eformRequestId ?? null,
            route: flow.route ?? null,
            managerId: flow.managerId ?? null,
            kadivId: flow.approvers?.kadiv?.userId ?? null,
            gmId: flow.approvers?.gm?.userId ?? null,
            signerPolicy: flow.signerPolicy ?? null,
            signerRuleVersion: flow.signerRuleVersion ?? null,
            managerName: flow.approvers?.manager?.name ?? null,
            managerJobTitle: flow.approvers?.manager?.jobTitle ?? null,
            kadivName: flow.approvers?.kadiv?.name ?? null,
            kadivJobTitle: flow.approvers?.kadiv?.jobTitle ?? null,
            gmName: flow.approvers?.gm?.name ?? null,
            gmJobTitle: flow.approvers?.gm?.jobTitle ?? null,
        }));
        const awaitingLabel = flow.signerRuleVersion === VPN_2027_RULE_VERSION ? 'menunggu form ber-TTD' : 'menunggu TTD basah';
        const stateTail = flow.approvalMode === 'PAPER_UPLOAD'
            ? flow.route === 'NONE' ? 'tanpa penandatangan' : (flow.signatureSource ? 'TTD pemohon ditempel' : awaitingLabel)
            : 'TTD pemohon';
        const actor = flow.creator ?? { id: requester.id, fullName: requester.fullName };
        const revLabel = flow.nasDraft && flow.creator
            ? `Draf disiapkan oleh ${flow.creator.fullName} untuk ${requester.fullName} · menunggu pemeriksaan & TTD pemohon`
            : flow.creator
                ? `Dibuat oleh ${flow.creator.fullName} untuk ${requester.fullName} · ${stateTail}`
                : `Dibuat dari pengajuan · ${stateTail}`;
        await manager.save(RequestDocumentRevision, manager.create(RequestDocumentRevision, {
            flowId: saved.id, version: FIRST_REVISION.version, kind: FIRST_REVISION.kind, label: revLabel, actorId: actor.id,
        }));
        const systemEvent: TicketSystemEvent = {
            v: 1,
            actor: { id: actor.id, name: actor.fullName },
            changes: [],
            ...(flow.eformRequestId && flow.formType ? {
                eformRequest: {
                    id: flow.eformRequestId,
                    code: eformCode(flow.eformRequestId),
                    formType: flow.formType,
                    phase: flow.nasDraft ? 'PROPOSED' : 'SUBMITTED',
                },
            } : {}),
            ...(flow.signatureSource ? { signatureSource: flow.signatureSource } : {}),
            ...(flow.savedForNext ? { savedForNext: true } : {}),
        };
        const content = flow.nasDraft && flow.creator
            ? `System: ${flow.creator.fullName} menyiapkan draf E-Form Synology NAS untuk ${requester.fullName} (menunggu pemeriksaan, TTD, dan pengiriman pemohon)`
            : flow.creator
                ? `System: ${flow.creator.fullName} membuat ${KIND_LABEL[flow.kind]} untuk ${requester.fullName}`
                : `System: ${requester.fullName} membuat ${KIND_LABEL[flow.kind]}`;
        await manager.save(TicketMessage, manager.create(TicketMessage, {
            ticketId: ticket.id,
            senderId: actor.id,
            isSystemMessage: true,
            content,
            systemEvent,
        }));
    }
}

/** Form item -> draft item; the per-item recipient is stored in its own column and, for older readers, with the item's fields. */
function toDraftItem(item: HardwareTicketItemDto) {
    return {
        catalogId: item.catalogId,
        manualName: item.manualName,
        quantity: item.quantity,
        notes: item.note,
        recipientName: item.recipientName,
        replacesName: item.replacesName,
        customFields: { ...(item.fields ?? {}), ...(item.recipientName ? { recipientName: item.recipientName } : {}) },
    };
}

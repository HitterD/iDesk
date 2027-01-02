import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { EFormRequest, EFormStatus, EFormType, type EFormApprovalMode } from '../entities/eform-request.entity';
import { EFormSignedUpload } from '../entities/eform-signed-upload.entity';
import { EFORM_PROPOSER_ROLES } from '../eform-roles.constants';
import { HandlingTeam, Ticket, TICKET_INACTIVE_STATUSES } from '../../ticketing/entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { canAccessDraft, isUnsubmittedDraft } from '../../request-flow/domain/eform-delegation';
import { assertDraftVisible } from '../../ticketing/utils/draft-visibility.util';
import { isTicketRequesterSide, validateTicketAccess } from '../../ticketing/utils/oracle-ticket-access.util';
import { validateTicketSiteAccess } from '../../ticketing/utils/site-access.util';
import { NotificationService } from '../../notifications/notification.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { TicketEFormLinkService } from './ticket-eform-link.service';
import { ACCESS_KEPT_KEY } from '../../request-flow/domain/access-issue';
import { accessName, eformCode } from './eform-ticket.util';

/** Type-specific fields IT may prefill; everything else in `details` is ignored. */
const DETAIL_KEYS = ['kebutuhanAkses', 'proposedEmail', 'hostname', 'flashdiskInfo', 'folderPath'] as const;
const DETAIL_MAX = 300;

/** What the ticket's card shows about one e-form request proposed from it. */
export interface TicketEFormSummary {
    id: string;
    code: string;
    /** Running document number once submitted, e.g. F/ICT/04/0012. */
    documentNumber: string | null;
    formType: EFormType;
    approvalMode: EFormApprovalMode;
    status: EFormStatus;
    note: string;
    requesterId: string;
    proposedBy: { id: string; name: string } | null;
    approverName: string | null;
    /** Whether the GM approves after the manager (VPN by default; ICT may switch it). */
    requiresGm: boolean;
    rejectionReason: string | null;
    administrativeClosureReason?: string;
    /** Closed without a new signed form, but the access given earlier still stands. */
    accessKept?: boolean;
    createdAt: Date;
    submittedAt: Date | null;
    resolvedAt: Date | null;
    signedUploads?: Array<{
        id: string;
        version: number;
        status: string;
        revisionReason: string | null;
        createdAt: Date;
        files: Array<{
            id: string; fileName: string; mimeType: string; sizeBytes: number;
            numberUpdate?: { from: string; to: string; at: string };
            original?: { id: string; sizeBytes: number };
        }>;
    }>;
}

/**
 * E-form access raised from an IT support ticket. IT proposes the access type and what it knows; the request stays
 * a draft until the requester completes, signs and submits it on the e-form page (which runs approval as usual).
 */
@Injectable()
export class TicketEFormService {
    constructor(
        @InjectRepository(Ticket) private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @InjectRepository(EFormRequest) private readonly repo: Repository<EFormRequest>,
        private readonly link: TicketEFormLinkService,
        private readonly notifications: NotificationService,
    ) {}

    async listForTicket(viewerId: string, ticketId: string): Promise<TicketEFormSummary[]> {
        const viewer = await this.userRepo.findOne({ where: { id: viewerId } });
        const ticket = await this.ticketRepo.findOne({ where: { id: ticketId }, relations: ['participants'] });
        if (!viewer || !ticket) throw new NotFoundException('Tiket tidak ditemukan');
        if (!isTicketRequesterSide(viewer.id, ticket)) this.assertStaffAccess(viewer, ticket);
        await assertDraftVisible(this.ticketRepo.manager, ticket, viewer);
        const rows = await this.repo.find({ where: { sourceTicketId: ticket.id }, select: ['id', 'status', 'requesterId', 'proposedById', 'submittedAt'], order: { createdAt: 'ASC' } });
        const who = { userId: viewer.id, role: viewer.role, siteId: viewer.siteId ?? null };
        const visible = rows.filter((row) => !isUnsubmittedDraft(row) || canAccessDraft(who, {
            requesterId: row.requesterId, createdById: ticket.createdById === viewer.id ? viewer.id : row.proposedById, siteId: ticket.siteId,
        }));
        return this.summarize(visible.map((row) => row.id));
    }

    /** The requester declines an unsigned proposal, or IT withdraws it. */
    async cancelProposal(userId: string, requestId: string): Promise<TicketEFormSummary> {
        const request = await this.repo.findOne({ where: { id: requestId } });
        if (!request?.sourceTicketId) throw new NotFoundException('Usulan akses tidak ditemukan');
        const isRequester = request.requesterId === userId;
        if (!isRequester) await this.loadForStaff(userId, request.sourceTicketId);
        if (request.status !== EFormStatus.DRAFT) throw new BadRequestException('Usulan ini sudah diajukan atau dibatalkan.');
        request.status = EFormStatus.CANCELLED;
        await this.repo.save(request);
        await this.link.record(request.id, isRequester ? 'DECLINED' : 'WITHDRAWN', { actorId: userId });
        const [summary] = await this.summarize([request.id]);
        return summary;
    }

    private async loadForStaff(actorId: string, ticketId: string): Promise<{ actor: User; ticket: Ticket }> {
        const actor = await this.userRepo.findOne({ where: { id: actorId } });
        const ticket = await this.ticketRepo.findOne({ where: { id: ticketId }, relations: ['participants'] });
        if (!actor || !ticket) throw new NotFoundException('Tiket tidak ditemukan');
        if (!EFORM_PROPOSER_ROLES.includes(actor.role as UserRole)) {
            throw new ForbiddenException('Hanya tim IT yang bisa mengusulkan akses E-Form.');
        }
        this.assertStaffAccess(actor, ticket);
        return { actor, ticket };
    }

    private assertStaffAccess(user: User, ticket: Ticket): void {
        validateTicketAccess(user, ticket);
        validateTicketSiteAccess(user.role as UserRole, user.siteId ?? null, ticket.siteId ?? null);
    }

    private async summarize(ids: string[]): Promise<TicketEFormSummary[]> {
        if (ids.length === 0) return [];
        const requests = await this.repo.find({ where: { id: In(ids) }, relations: ['currentApprover'], order: { createdAt: 'ASC' } });
        const proposerIds = [...new Set(requests.map((r) => r.proposedById).filter((id): id is string => !!id))];
        const proposers = proposerIds.length ? await this.userRepo.find({ where: { id: In(proposerIds) }, select: { id: true, fullName: true } }) : [];
        const paperIds = requests.filter((r) => r.approvalMode === 'PAPER_UPLOAD').map((r) => r.id);
        const uploads = paperIds.length && typeof this.repo.manager?.find === 'function'
            ? await this.repo.manager.find(EFormSignedUpload, {
                // The chat card never needs a discarded file, and only IT may know of one (it can be someone else's form).
                where: { eformRequestId: In(paperIds), status: Not('DISCARDED') },
                order: { version: 'DESC' },
            })
            : [];
        const uploadsByReq = new Map<string, EFormSignedUpload[]>();
        for (const u of uploads) {
            const list = uploadsByReq.get(u.eformRequestId) ?? [];
            list.push(u);
            uploadsByReq.set(u.eformRequestId, list);
        }
        return requests.map((request) => {
            const proposer = proposers.find((u) => u.id === request.proposedById);
            const reqUploads = uploadsByReq.get(request.id) ?? [];
            const closureReason = request.formData?.administrativeClosureReason;
            return {
                id: request.id,
                code: eformCode(request.id),
                documentNumber: request.documentNumber ?? null,
                formType: request.formType,
                approvalMode: request.approvalMode ?? 'IN_APP',
                status: request.status,
                note: String(request.formData?.alasan ?? ''),
                requesterId: request.requesterId,
                proposedBy: proposer ? { id: proposer.id, name: proposer.fullName } : null,
                approverName: request.currentApprover?.fullName ?? null,
                requiresGm: Boolean(request.requiresGm),
                rejectionReason: request.rejectionReason || null,
                ...(request.status === EFormStatus.CANCELLED && typeof closureReason === 'string' ? { administrativeClosureReason: closureReason } : {}),
                ...(request.status === EFormStatus.CANCELLED && request.formData?.[ACCESS_KEPT_KEY] ? { accessKept: true } : {}),
                createdAt: request.createdAt,
                submittedAt: request.submittedAt ?? null,
                resolvedAt: request.resolvedAt ?? null,
                ...(reqUploads.length > 0 || request.approvalMode === 'PAPER_UPLOAD'
                    ? {
                        signedUploads: reqUploads.map((u) => ({
                            id: u.id,
                            version: u.version,
                            status: u.status,
                            revisionReason: u.revisionReason ?? null,
                            createdAt: u.createdAt,
                            files: (u.files ?? []).map((f) => ({
                                id: f.id, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes,
                                ...(f.numberUpdate ? { numberUpdate: f.numberUpdate } : {}),
                                ...(f.original ? { original: { id: f.original.id, sizeBytes: f.original.sizeBytes } } : {}),
                            })),
                        })),
                    }
                    : {}),
            };
        });
    }
}

function pickDetails(details: Record<string, unknown> | undefined): Record<string, string> {
    const picked: Record<string, string> = {};
    for (const key of DETAIL_KEYS) {
        const value = details?.[key];
        if (typeof value === 'string' && value.trim()) picked[key] = value.trim().slice(0, DETAIL_MAX);
    }
    return picked;
}

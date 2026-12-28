import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, QueryFailedError, Repository } from 'typeorm';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { extname, join } from 'path';
import { randomBytes } from 'crypto';
import { Ticket, TicketSource, TicketType, TICKET_INACTIVE_STATUSES } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { User } from '../../users/entities/user.entity';
import { TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { TicketMessagingService } from '../../ticketing/services/ticket-messaging.service';
import { TicketResolutionService } from '../../ticketing/services/ticket-resolution.service';
import { isTicketRequesterSide } from '../../ticketing/utils/oracle-ticket-access.util';
import { CreateTicketDto } from '../../ticketing/dto/create-ticket.dto';
import type { AttachmentInfo } from '../../ticketing/entities/ticket-message.entity';
import { ATTACHMENT_EXTENSIONS, validateFileMagicBytes } from '../../../shared/core/validators/magic-bytes.validator';
import { UPLOAD_ROOT } from '../../ticketing/presentation/interceptors/attachment-upload.interceptor';
import { IpopCatalogService } from './ipop-catalog.service';
import { IPOP_MAX_ATTACHMENT_BYTES, IpopAttachmentDto, IpopConfirmResolutionDto, IpopCreateTicketDto, IpopReplyDto, IpopTicketQueryDto } from './dto/ipop-ticket.dto';
import { pickPublicBaseUrl } from '../../../shared/mail/app-url.util';

export const IPOP_SOURCE = 'IPOP';

/**
 * Who is calling the ticket API: iPop, or a connected app (EBBK, ...). Decides which tickets it may see, which
 * modules it may file into and how its tickets are tagged. iPop keeps its original behaviour (IPOP_SCOPE).
 */
export interface PartnerScope {
    /** externalSource of the tickets it files; also its `origin` in views. */
    source: string;
    /** Ticket channel recorded on its tickets. */
    ticketSource: TicketSource;
    /** Module slugs it may file into; null = every module. */
    modules: string[] | null;
    /** true: sees only the tickets it filed. false (iPop): also iDesk-filed tickets of NIK holders. */
    ownTicketsOnly: boolean;
}

export const IPOP_SCOPE: PartnerScope = { source: IPOP_SOURCE, ticketSource: TicketSource.IPOP, modules: null, ownTicketsOnly: false };

/** Whether a caller may read (and be told about) a ticket. */
export function isVisibleTo(scope: PartnerScope, ticket: Pick<Ticket, 'externalSource' | 'ticketType'> & { user?: { employeeId?: string | null } | null }): boolean {
    return scope.ownTicketsOnly ? ticket.externalSource === scope.source : isIpopVisible(ticket);
}
/** Ticket types a requester never sees in iDesk "My Tickets"; iPop mirrors that view. */
const HIDDEN_FROM_REQUESTER: TicketType[] = [TicketType.ICT_BUDGET, TicketType.HARDWARE_INSTALLATION];
const MAX_LIST = 100;
const PG_UNIQUE_VIOLATION = '23505';

/** What iPop may see of a ticket: progress only. The public chat has its own endpoint; internal notes never leave iDesk. */
export interface IpopTicketView {
    ticketId: string;
    ticketNumber: string;
    externalRef: string | null;
    /** Where the ticket was filed: through the calling app ('IPOP', 'EBBK', ...), or directly in iDesk ('IDESK'). */
    origin: string;
    /** Who submitted it for the requester in the calling app (connected apps only; absent for iPop). */
    submittedBy?: { nik: string | null; name: string | null } | null;
    /** Owner of the ticket, so iPop can attach iDesk-filed tickets to the right user. */
    requester: { nik: string | null; name: string | null };
    status: string;
    priority: string;
    module: string;
    category: string;
    title: string;
    /** PIC; `nik` is their HRIS NIK (null when the account has none). */
    assignee: { name: string; nik: string | null } | null;
    slaTarget: string | null;
    /** End of the requester's confirmation window while RESOLVED (iDesk closes the ticket after it); else null. */
    resolutionDeadlineAt: string | null;
    /** ICT visit of a hardware-installation ticket (UTC), so iPop can put it on the requester's calendar. */
    visit: IpopVisit | null;
    createdAt: string;
    updatedAt: string;
    resolvedAt: string | null;
    closedAt: string | null;
    url: string;
}

export interface IpopVisit {
    start: string;
    end: string;
    hardwareType: string | null;
}

/** One public chat message of a ticket, as plain text. */
export interface IpopMessageView {
    id: string;
    sender: { name: string | null };
    /** True when the requester wrote it (their own side of the conversation). */
    fromRequester: boolean;
    content: string;
    attachments: { name: string }[];
    createdAt: string;
}

export interface IpopMessagesView {
    ticketNumber: string;
    url: string;
    messages: IpopMessageView[];
}

export interface IpopCreateResult {
    created: boolean;
    ticket: IpopTicketView;
}

@Injectable()
export class IpopTicketService {
    private readonly logger = new Logger(IpopTicketService.name);

    constructor(
        @InjectRepository(Ticket) private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        @InjectRepository(TicketMessage) private readonly messageRepo: Repository<TicketMessage>,
        private readonly catalog: IpopCatalogService,
        private readonly ticketCreate: TicketCreateService,
        private readonly config: ConfigService,
        private readonly messaging: TicketMessagingService,
        private readonly resolution: TicketResolutionService,
    ) {}

    async create(dto: IpopCreateTicketDto, scope: PartnerScope = IPOP_SCOPE): Promise<IpopCreateResult> {
        // Idempotent: a retried request (timeout, network blip) returns the first ticket.
        const existing = await this.findByRef(dto.externalRef, scope);
        if (existing) return { created: false, ticket: this.toView(existing, scope) };

        if (scope.modules && !scope.modules.includes(dto.module)) {
            throw new ForbiddenException(`This app may not file tickets into module "${dto.module}"`);
        }
        const requester = await this.resolveRequester(dto.requester);
        const submitter = dto.submittedBy ? await this.resolveRequester(dto.submittedBy, 'Submitter') : null;
        const route = await this.catalog.resolveRoute(dto.module, dto.category);
        const saved = await this.storeAttachments(dto.attachments ?? [], scope.source.toLowerCase());

        const createDto: CreateTicketDto = {
            title: dto.title,
            description: dto.description,
            priority: dto.priority,
            category: route.category,
            ticketType: route.ticketType,
            source: scope.ticketSource,
            device: dto.device,
            software: dto.software,
            criticalReason: dto.criticalReason,
            isHardwareInstallation: route.isHardwareInstallation || undefined,
            scheduledDate: route.isHardwareInstallation ? dto.scheduledDate : undefined,
            scheduledTime: route.isHardwareInstallation ? dto.scheduledTime : undefined,
            hardwareType: route.isHardwareInstallation ? dto.hardwareType : undefined,
            userAcknowledged: route.isHardwareInstallation || undefined,
        } as CreateTicketDto;

        try {
            const ticket = await this.ticketCreate.createTicket(
                requester.id,
                createDto,
                saved.map((a) => a.path),
                saved,
                { source: scope.source, ref: dto.externalRef, ...(submitter ? { filedById: submitter.id } : {}) },
            );
            const full = await this.loadTicket(ticket.id);
            this.logger.log(`${scope.source} ${dto.externalRef} -> ticket ${ticket.ticketNumber} (${route.module.slug})`);
            return { created: true, ticket: this.toView(full ?? ticket, scope) };
        } catch (error) {
            await this.discard(saved);
            // Two concurrent retries: the unique (externalSource, externalRef) index lets one win.
            if (error instanceof QueryFailedError && (error as any).driverError?.code === PG_UNIQUE_VIOLATION) {
                const winner = await this.findByRef(dto.externalRef, scope);
                if (winner) return { created: false, ticket: this.toView(winner, scope) };
            }
            throw error;
        }
    }

    /** `ref` = ticket number or iDesk ticket id. */
    async getByNumber(ref: string, scope: PartnerScope = IPOP_SCOPE): Promise<IpopTicketView> {
        const ticket = await this.ticketRepo.findOne({ where: whereRef(ref), relations: VIEW_RELATIONS });
        if (!ticket || !isVisibleTo(scope, ticket)) throw new NotFoundException(`No ticket ${ref} visible to this app`);
        return this.toView(ticket, scope);
    }

    /**
     * The public conversation of a ticket, oldest first (the latest MAX_MESSAGES). Internal
     * notes and system messages never leave iDesk; files are listed by name and opened in iDesk.
     */
    async getMessages(ticketNumber: string, scope: PartnerScope = IPOP_SCOPE): Promise<IpopMessagesView> {
        const ticket = await this.ticketRepo.findOne({ where: { ticketNumber }, relations: VIEW_RELATIONS });
        if (!ticket || !isVisibleTo(scope, ticket)) throw new NotFoundException(`No ticket ${ticketNumber} visible to this app`);
        const rows = await this.messageRepo.find({
            where: { ticketId: ticket.id, isInternal: false, isSystemMessage: false, deletedAt: IsNull() },
            relations: ['sender'],
            order: { createdAt: 'DESC' },
            take: MAX_MESSAGES,
        });
        return {
            ticketNumber: ticket.ticketNumber,
            url: this.toView(ticket, scope).url,
            messages: rows.reverse().map((m) => ({
                id: m.id,
                sender: { name: m.sender?.fullName ?? null },
                fromRequester: !!m.senderId && m.senderId === ticket.userId,
                content: plainText(m.content),
                attachments: attachmentNames(m),
                createdAt: new Date(m.createdAt).toISOString(),
            })),
        };
    }

    /**
     * Posts a public chat message as the person with this NIK, through iDesk's normal reply path (same
     * events, SLA and notifications as typing it in iDesk). Only the ticket's requester side or its
     * assigned agent may reply this way; anyone else gets 403.
     */
    async reply(ref: string, dto: IpopReplyDto, scope: PartnerScope = IPOP_SCOPE): Promise<{ id: string; createdAt: string }> {
        const ticket = await this.ticketRepo.findOne({ where: whereRef(ref), relations: [...VIEW_RELATIONS, 'participants'] });
        if (!ticket || !isVisibleTo(scope, ticket)) throw new NotFoundException(`No ticket ${ref} visible to this app`);
        const user = await this.activeUserByNik(dto.nik);
        const allowed = isTicketRequesterSide(user.id, ticket) || ticket.assignedToId === user.id;
        if (!allowed) throw new ForbiddenException('Only the requester side or the assigned agent can reply from this app');
        const content = dto.content.trim();
        if (!content) throw new BadRequestException('Message cannot be empty');
        const saved = await this.messaging.replyToTicket(ticket.id, user.id, content, [], [], false, [], dto.clientRequestId);
        return { id: saved.id, createdAt: new Date(saved.createdAt).toISOString() };
    }

    /**
     * Confirms a RESOLVED ticket as the person with this NIK, through the same service as iDesk's own confirm
     * button. That service allows only the ticket's requester (403 otherwise) and closes the ticket.
     */
    async confirmResolution(ticketId: string, dto: IpopConfirmResolutionDto): Promise<IpopTicketView> {
        // The iPop signature does not cover the URL: closing is final, so the signed body must name the ticket.
        if (dto.ticketId.toLowerCase() !== ticketId.toLowerCase()) {
            throw new BadRequestException('ticketId in the body does not match the URL');
        }
        const ticket = await this.loadTicket(ticketId);
        if (!ticket || !isVisibleTo(IPOP_SCOPE, ticket)) throw new NotFoundException(`No ticket ${ticketId} visible to this app`);
        const user = await this.activeUserByNik(dto.nik);
        return this.toView(await this.resolution.confirmResolution(ticket.id, user.id));
    }

    async find(query: IpopTicketQueryDto, scope: PartnerScope = IPOP_SCOPE): Promise<IpopTicketView[]> {
        if (query.externalRef) {
            const ticket = await this.findByRef(query.externalRef, scope);
            return ticket ? [this.toView(ticket, scope)] : [];
        }
        if (!query.nik) {
            throw new BadRequestException('Provide externalRef or nik');
        }
        const user = await this.userRepo.findOne({ where: { employeeId: query.nik }, select: ['id'] });
        if (!user) return [];
        // Every ticket of this requester (filed in iPop or in iDesk), as in iDesk "My Tickets".
        const mine = {
            userId: user.id,
            ...(query.state === 'open' ? { status: Not(In(TICKET_INACTIVE_STATUSES)) } : {}),
        };
        const visibleTypes = { ...mine, ticketType: Not(In(HIDDEN_FROM_REQUESTER)) };
        const tickets = await this.ticketRepo.find({
            // iPop treats a ticket missing here as removed: like isIpopVisible, its own tickets come back whatever their type.
            where: scope.ownTicketsOnly
                ? { ...visibleTypes, externalSource: scope.source }
                : [visibleTypes, { ...mine, externalSource: IPOP_SOURCE }],
            relations: VIEW_RELATIONS,
            order: { createdAt: 'DESC' },
            take: MAX_LIST,
        });
        return tickets.map((t) => this.toView(t, scope));
    }

    /** Public progress view (also the webhook payload). */
    toView(ticket: Ticket, scope: PartnerScope = IPOP_SCOPE): IpopTicketView {
        const base = pickPublicBaseUrl(this.config.get<string>('FRONTEND_URL'));
        return {
            ticketId: ticket.id,
            ticketNumber: ticket.ticketNumber,
            externalRef: ticket.externalRef ?? null,
            origin: ticket.externalSource === scope.source ? scope.source : 'IDESK',
            requester: { nik: ticket.user?.employeeId ?? null, name: ticket.user?.fullName ?? null },
            ...(scope.ownTicketsOnly ? {
                submittedBy: ticket.createdBy ? { nik: ticket.createdBy.employeeId ?? null, name: ticket.createdBy.fullName ?? null } : null,
            } : {}),
            status: ticket.status,
            priority: ticket.priority,
            module: moduleSlugOf(ticket),
            category: ticket.category,
            title: ticket.title,
            assignee: ticket.assignedTo ? { name: ticket.assignedTo.fullName, nik: ticket.assignedTo.employeeId || null } : null,
            slaTarget: ticket.slaTarget ? new Date(ticket.slaTarget).toISOString() : null,
            resolutionDeadlineAt: ticket.resolutionDeadlineAt ? new Date(ticket.resolutionDeadlineAt).toISOString() : null,
            visit: visitOf(ticket),
            createdAt: new Date(ticket.createdAt).toISOString(),
            updatedAt: new Date(ticket.updatedAt).toISOString(),
            resolvedAt: ticket.resolvedAt ? new Date(ticket.resolvedAt).toISOString() : null,
            closedAt: ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null,
            url: `${base}/client/tickets/${ticket.id}`,
        };
    }

    loadTicket(id: string): Promise<Ticket | null> {
        return this.ticketRepo.findOne({ where: { id }, relations: VIEW_RELATIONS });
    }

    private findByRef(externalRef: string, scope: PartnerScope): Promise<Ticket | null> {
        return this.ticketRepo.findOne({
            where: { externalSource: scope.source, externalRef },
            relations: VIEW_RELATIONS,
        });
    }

    private async activeUserByNik(nik: string): Promise<User> {
        const user = await this.userRepo.findOne({ where: { employeeId: nik } });
        if (!user || user.isActive === false) throw new UnprocessableEntityException('No active iDesk account for this NIK');
        return user;
    }

    /** The person must already exist in iDesk (HRIS is the single source of users). */
    private async resolveRequester(requester: { nik?: string; email?: string }, role = 'Requester'): Promise<User> {
        const user = requester.nik
            ? await this.userRepo.findOne({ where: { employeeId: requester.nik } })
            : await this.userRepo.findOne({ where: { email: requester.email!.toLowerCase() } });
        if (!user) {
            throw new UnprocessableEntityException(`${role} is not registered in iDesk (match by NIK/email failed)`);
        }
        if (!user.isActive) {
            throw new UnprocessableEntityException(`${role} account is inactive in iDesk`);
        }
        return user;
    }

    /** Decodes, size/type-checks and writes the base64 attachments; all-or-nothing. */
    private async storeAttachments(files: IpopAttachmentDto[], folder: string): Promise<AttachmentInfo[]> {
        if (files.length === 0) return [];
        const dir = join(UPLOAD_ROOT, 'tickets', folder);
        await mkdir(dir, { recursive: true });
        const saved: AttachmentInfo[] = [];
        try {
            for (const file of files) {
                const ext = extname(file.fileName).toLowerCase();
                if (!ATTACHMENT_EXTENSIONS.includes(ext)) {
                    throw new BadRequestException(`File type of "${file.fileName}" is not allowed (${ATTACHMENT_EXTENSIONS.join(', ')})`);
                }
                const buffer = Buffer.from(file.contentBase64, 'base64');
                if (buffer.length === 0 || buffer.length > IPOP_MAX_ATTACHMENT_BYTES) {
                    throw new BadRequestException(`"${file.fileName}" must be between 1 byte and 10 MB`);
                }
                if (!validateFileMagicBytes({ originalname: file.fileName, buffer } as Express.Multer.File)) {
                    throw new BadRequestException(`"${file.fileName}" content does not match its extension`);
                }
                const name = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}${ext}`;
                await writeFile(join(dir, name), buffer);
                saved.push({
                    path: `/uploads/tickets/${folder}/${name}`,
                    name: file.fileName.slice(0, 200),
                    size: buffer.length,
                    mime: mimeOf(ext),
                });
            }
            return saved;
        } catch (error) {
            await this.discard(saved);
            throw error;
        }
    }

    private async discard(files: AttachmentInfo[]): Promise<void> {
        await Promise.all(files.map((f) => unlink(join(UPLOAD_ROOT, f.path.replace(/^\/uploads\//, ''))).catch(() => undefined)));
    }
}

const VIEW_RELATIONS = ['assignedTo', 'user', 'createdBy'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MESSAGES = 200;
/** Agents have no iPop copy of a ticket, so iPop may only know its iDesk id. */
const whereRef = (ref: string) => (UUID.test(ref) ? { id: ref } : { ticketNumber: ref });
/** iDesk books installation slots in WIB (UTC+7, no DST). */
const WIB_OFFSET_MS = 7 * 3_600_000;
const DEFAULT_VISIT_MS = 3_600_000;
const HTML_ENTITIES: Readonly<Record<string, string>> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

/**
 * Start/end of the ICT visit: the local date of `scheduledDate` plus the first time in
 * `scheduledTime` ("09:00", or "09.00 - 11.00" for request-driven installs, whose second
 * time is the end). One hour when no end is given.
 */
export function visitOf(ticket: Pick<Ticket, 'isHardwareInstallation' | 'scheduledDate' | 'scheduledTime' | 'hardwareType'>): IpopVisit | null {
    if (!ticket.isHardwareInstallation || !ticket.scheduledDate) return null;
    const times = [...(ticket.scheduledTime ?? '').matchAll(/(\d{1,2})[:.](\d{2})/g)].map((m) => Number(m[1]) * 60 + Number(m[2]));
    if (times.length === 0) return null;
    const midnight = Date.parse(`${localDateKey(new Date(ticket.scheduledDate), DEFAULT_TIMEZONE)}T00:00:00Z`) - WIB_OFFSET_MS;
    const start = midnight + times[0] * 60_000;
    const end = times[1] > times[0] ? midnight + times[1] * 60_000 : start + DEFAULT_VISIT_MS;
    return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), hardwareType: ticket.hardwareType ?? null };
}

/** Chat markup to plain text, keeping paragraph and line breaks. */
export function plainText(content: string | null | undefined): string {
    return (content ?? '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_m, name: string) => HTML_ENTITIES[name])
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function attachmentNames(m: Pick<TicketMessage, 'attachments' | 'attachmentInfo'>): { name: string }[] {
    if (m.attachmentInfo?.length) return m.attachmentInfo.map((a) => ({ name: a.name }));
    return (m.attachments ?? []).map((p) => ({ name: p.split('/').pop() || 'file' }));
}

/**
 * Tickets iPop may read and be notified about: filed through iPop, or filed in iDesk for
 * a requester with a NIK (the link to the iPop user), excluding types the requester does
 * not see in iDesk either.
 */
export function isIpopVisible(ticket: Pick<Ticket, 'externalSource' | 'ticketType'> & { user?: { employeeId?: string | null } | null }): boolean {
    if (ticket.externalSource === IPOP_SOURCE) return true;
    if (HIDDEN_FROM_REQUESTER.includes(ticket.ticketType as TicketType)) return false;
    return !!ticket.user?.employeeId;
}

const MODULE_BY_TEAM: Readonly<Record<string, string>> = {
    ORACLE_DEV: 'oracle-k2',
    WEB_DEV: 'web-developer',
    MOBILE_DEV: 'mobile-developer',
};

/** Module slug of a ticket, from its handling team (tickets are routed by team). */
export function moduleSlugOf(ticket: Pick<Ticket, 'handlingTeam'>): string {
    return MODULE_BY_TEAM[ticket.handlingTeam as string] ?? 'it-support';
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
    '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip',
    '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function mimeOf(ext: string): string {
    return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

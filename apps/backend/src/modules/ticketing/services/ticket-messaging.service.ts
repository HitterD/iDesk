import { Injectable, Inject, NotFoundException, BadRequestException, ForbiddenException, forwardRef, Optional, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, QueryFailedError, Repository, DataSource, In } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import { AttachmentInfo, TicketMessage } from '../entities/ticket-message.entity';
import { SlaConfig } from '../entities/sla-config.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { EventsGateway } from '../presentation/gateways/events.gateway';
import { TicketRepliedEvent } from '../events/ticket-replied.event';
import { isRequestFlowApprover, resolveTicketViewerAccessWithFlow } from './ticket-oracle-access';
import { canAccessTicketObject, isTicketRequesterSide } from '../utils/oracle-ticket-access.util';
import { canAccessTicketSite } from '../utils/site-access.util';
import { TICKET_CLOSED_MESSAGE } from '../utils/resolution-deadline.util';
import { SlaClockService, SLA_RESPONDER_ROLES } from './sla-clock.service';
import { presentInThread, presentThread, PresentedThreadMessage, ThreadMessage, withDeletedQuote } from '../utils/message-presenter.util';
import { loadMentionNames } from '../utils/mention-names.util';
import { TicketMentionService } from './ticket-mention.service';
import { isNonSlaTicket } from '../utils/non-sla-ticket.util';
import { hasOnlyValidSheetFormats, SHEET_FORMAT_INVALID_MESSAGE, SHEET_MESSAGE_MAX_LENGTH } from '../../../shared/core/validators/sheet-format.validator';

const PG_UNIQUE_VIOLATION = '23505';
/** One message per ticket + sender + clientRequestId (migration CreatePrivateTicketNotes). */
const MESSAGE_REQUEST_INDEX = 'IDX_ticket_message_request';

function isRepeatedRequest(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    const { code, constraint } = error.driverError as { code?: string; constraint?: string };
    return code === PG_UNIQUE_VIOLATION && constraint === MESSAGE_REQUEST_INDEX;
}

@Injectable()
export class TicketMessagingService {
    private readonly logger = new Logger(TicketMessagingService.name);

    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(TicketMessage)
        private readonly messageRepo: Repository<TicketMessage>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(SlaConfig)
        private readonly slaConfigRepo: Repository<SlaConfig>,
        private readonly dataSource: DataSource,
        private readonly eventsGateway: EventsGateway,
        private readonly eventEmitter: EventEmitter2,
        private readonly slaClock: SlaClockService,
        @Optional() private readonly mentions?: TicketMentionService,
    ) { }

    private async allowedMentions(ticketId: string, userId: string, requested: string[], isInternal: boolean): Promise<string[]> {
        if (!requested?.length) return [];
        if (!this.mentions) {
            // Fail closed, but loudly: a module without TicketMentionService would silently drop every mention.
            this.logger.warn('Mentions dropped: TicketMentionService is not available');
            return [];
        }
        const sender = await this.userRepo.findOne({ where: { id: userId } });
        if (!sender) return [];
        return this.mentions.filterAllowed(ticketId, { id: sender.id, role: sender.role, siteId: sender.siteId ?? null }, requested, { internal: isInternal });
    }

    /** Names of the people a list of messages mentions, for the chat's mention chips. */
    private mentionNames(messages: ThreadMessage[]): Promise<Map<string, string>> {
        return loadMentionNames(this.userRepo.manager, messages);
    }

    async findMessages(ticketId: string) {
        return this.messageRepo.find({
            where: { ticketId },
            relations: ['sender'],
            order: { createdAt: 'ASC' },
        });
    }

    async getMessages(ticketId: string, userRole?: UserRole, userSiteId: string | null = null, userId?: string): Promise<PresentedThreadMessage<TicketMessage>[]> {
        const ticket = await this.ticketRepo.findOne({
            where: { id: ticketId },
            relations: ['participants'],
            select: ['id', 'category', 'ticketType', 'handlingTeam', 'siteId', 'userId', 'createdById', 'assignedToId'],
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const access = userRole
            ? await resolveTicketViewerAccessWithFlow(ticket, { id: userId, role: userRole, siteId: userSiteId }, this.ticketRepo.manager)
            : 'handler';

        const messages = await this.messageRepo.find({
            where: {
                ticketId,
                ...(access === 'requester' ? { isInternal: false } : {}),
            },
            relations: ['sender', 'pinnedBy', 'reactions', 'reactions.user'],
            order: { createdAt: 'ASC', id: 'ASC' },
        });
        const pinViewer = userId || userRole ? { id: userId, role: userRole, assignedToId: ticket.assignedToId ?? null } : undefined;
        return presentThread(messages, await this.mentionNames(messages), pinViewer);
    }

    /**
     * Get messages with pagination (4.2.2 Message Pagination)
     * More efficient for tickets with many messages
     * @param userRole - Used to filter internal messages for customers
     */
    async getMessagesPaginated(
        ticketId: string,
        page: number = 1,
        limit: number = 20,
        userRole?: UserRole,
        userSiteId: string | null = null,
        userId?: string,
    ): Promise<{
        data: PresentedThreadMessage<TicketMessage>[];
        meta: { total: number; page: number; limit: number; totalPages: number; hasNextPage: boolean; hasPrevPage: boolean };
    }> {
        const ticket = await this.ticketRepo.findOne({
            where: { id: ticketId },
            relations: ['participants'],
            select: ['id', 'category', 'ticketType', 'handlingTeam', 'siteId', 'userId', 'createdById', 'assignedToId'],
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const access = userRole
            ? await resolveTicketViewerAccessWithFlow(ticket, { id: userId, role: userRole, siteId: userSiteId }, this.ticketRepo.manager)
            : 'handler';

        const safePage = Math.max(1, Math.trunc(Number(page)) || 1);
        const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit)) || 20));
        const skip = (safePage - 1) * safeLimit;

        // Build query
        const qb = this.messageRepo
            .createQueryBuilder('msg')
            .leftJoinAndSelect('msg.sender', 'sender')
            .leftJoinAndSelect('msg.pinnedBy', 'pinnedBy')
            .leftJoinAndSelect('msg.reactions', 'reactions')
            .leftJoinAndSelect('reactions.user', 'reactionUser')
            .where('msg.ticketId = :ticketId', { ticketId });

        // Filter internal messages for the requester side
        if (access === 'requester') {
            qb.andWhere('msg.isInternal = :isInternal', { isInternal: false });
        }

        const total = await qb.getCount();

        const data = await qb
            .orderBy('msg.createdAt', 'DESC')
            .skip(skip)
            .take(safeLimit)
            .getMany();

        const totalPages = Math.ceil(total / safeLimit);

        const pageMessages = data.reverse(); // oldest first within the page
        // Originals on earlier pages are loaded too, so a reply to a deleted one never shows the old quote.
        const pageIds = new Set(pageMessages.map((m) => m.id));
        const missing = [...new Set(pageMessages.map((m) => m.replyToId).filter((id): id is string => !!id && !pageIds.has(id)))];
        const originals = missing.length
            ? await this.messageRepo.find({
                where: { ticketId, id: In(missing), ...(access === 'requester' ? { isInternal: false } : {}) },
                relations: ['sender'],
            })
            : [];

        const pinViewer = userId || userRole ? { id: userId, role: userRole, assignedToId: ticket.assignedToId ?? null } : undefined;
        return {
            data: presentThread([...originals, ...pageMessages], await this.mentionNames(pageMessages), pinViewer).slice(originals.length),
            meta: {
                total,
                page: safePage,
                limit: safeLimit,
                totalPages,
                hasNextPage: safePage < totalPages,
                hasPrevPage: safePage > 1,
            },
        };
    }


    async replyToTicket(
        ticketId: string,
        userId: string,
        content: string,
        files: string[] = [],
        mentionedUserIds: string[] = [],
        isInternal: boolean = false,
        attachmentInfo: AttachmentInfo[] = [],
        clientRequestId?: string,
        authorizePrivateShare?: (manager: import('typeorm').EntityManager) => Promise<void>,
        options: { replyToId?: string } = {},
    ) {
        // Every reply path (web, s2s, iPop, sharing a note) lands here, so the format line is
        // re-checked before anything is stored: those controllers bind @Body fields, not a DTO.
        if (!hasOnlyValidSheetFormats(content)) {
            throw new BadRequestException(SHEET_FORMAT_INVALID_MESSAGE);
        }
        if (content.length > SHEET_MESSAGE_MAX_LENGTH) {
            throw new BadRequestException(`Pesan terlalu panjang (maksimal ${SHEET_MESSAGE_MAX_LENGTH.toLocaleString('id-ID')} karakter)`);
        }

        // Only people the sender may mention on this ticket are stored and notified (never trust the client list).
        mentionedUserIds = await this.allowedMentions(ticketId, userId, mentionedUserIds, isInternal);

        // P1 fix: message insert + ticket status/SLA update were two separate
        // saves outside any transaction. A crash between them left the ticket
        // without its SLA timer started (or its firstResponseAt set). Now atomic
        // via dataSource.transaction. Event emit / WS push moved outside the
        // transaction so listeners only fire on commit.
        const store = async (manager: EntityManager) => {
            if (authorizePrivateShare) await authorizePrivateShare(manager);
            const ticket = await manager.findOne(Ticket, {
                where: { id: ticketId },
                relations: ['user', 'assignedTo', 'participants'],
            });
            if (!ticket) {
                throw new NotFoundException('Ticket not found');
            }

            const user = await manager.findOne(User, { where: { id: userId } });
            if (!user) {
                throw new NotFoundException('User not found');
            }
            const access = await resolveTicketViewerAccessWithFlow(ticket, user, manager);
            // The requester side chats like a requester: no internal notes and no
            // handler effects (first response, start of work), even when staff.
            if (access === 'requester' && isInternal) {
                throw new ForbiddenException('Only the handling team can add internal notes');
            }
            const isHandler = access === 'handler';

            if (clientRequestId) {
                const existing = await manager.findOne(TicketMessage, { where: { ticketId, senderId: userId, clientRequestId } });
                if (existing) return { savedMessage: existing, ticket, user, startedWork: false,
                    senderSideRole: user.role, isFirstAgentReply: false, duplicate: true, senderReadMarker: null, now: null, original: null };
            }
            // After the lookup above: a retry of a stored message gets its answer even once the ticket is closed.
            if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
                throw new BadRequestException(TICKET_CLOSED_MESSAGE);
            }
            const original = await this.replyTarget(manager, ticketId, options.replyToId, isHandler, isInternal);
            // Quoting a message deleted meanwhile: store the deleted quote, never its old text.
            if (original?.deletedAt) content = withDeletedQuote(content, original.sender?.fullName ?? '');

            // Create Message
            const message = manager.create(TicketMessage, {
                ticketId,
                senderId: userId,
                content,
                attachments: files,
                attachmentInfo: attachmentInfo.length > 0 ? attachmentInfo : null,
                isInternal,  // Mark as internal note if specified
                clientRequestId: clientRequestId ?? null,
                replyToId: original?.id ?? null,
                mentionedUserIds,
            });

            const savedMessage = await manager.save(TicketMessage, message);

            // === Track First Response Time & Work Start (public handler replies only) ===
            const isAgentOrAdmin = !isInternal && isHandler && SLA_RESPONDER_ROLES.includes(user.role);
            const isFirstAgentReply = !isInternal && isHandler && !ticket.firstResponseAt && SLA_RESPONDER_ROLES.includes(user.role);
            const nonSla = (isFirstAgentReply || (isAgentOrAdmin && ticket.status === TicketStatus.TODO))
                ? await isNonSlaTicket(manager, ticket)
                : false;

            if (isFirstAgentReply) {
                ticket.firstResponseAt = new Date();

                // Check if first response SLA was breached (never for non-SLA tickets)
                if (!nonSla && ticket.firstResponseTarget && ticket.firstResponseAt > new Date(ticket.firstResponseTarget)) {
                    ticket.isFirstResponseBreached = true;
                    this.logger.warn(`First Response SLA Breached for ticket #${ticket.ticketNumber}`);
                } else {
                    this.logger.log(`First Response recorded for ticket #${ticket.ticketNumber} - within SLA`);
                }
            }

            // Update Ticket Status if Agent/Handler replies publicly and ticket is still TODO
            const startedWork = isAgentOrAdmin && ticket.status === TicketStatus.TODO;
            if (startedWork) {
                ticket.status = TicketStatus.IN_PROGRESS;

                // Also start SLA timer if not started (never for non-SLA tickets)
                if (!nonSla && !ticket.slaStartedAt && await this.slaClock.startResolution(ticket)) {
                    this.logger.log(`SLA Timer started for ticket #${ticket.ticketNumber}. Target: ${ticket.slaTarget?.toISOString()}`);
                }
            }

            // === Update Unread Tracking (only for public messages — internal notes never move public unread state) ===
            const now = new Date();
            const senderSideRole = isHandler ? user.role : UserRole.USER;
            let senderReadMarker: 'agentLastReadAt' | 'userLastReadAt' | null = null;
            if (!isInternal) {
                ticket.lastMessageAt = now;
                // Unread tracking is two-sided: a requester-side staff reply counts as the user side.
                ticket.lastMessageSenderRole = senderSideRole;
                senderReadMarker = isHandler ? 'agentLastReadAt' : 'userLastReadAt';
                ticket[senderReadMarker] = now;
            }

            // Save ticket changes
            await manager.save(Ticket, ticket);

            return { savedMessage, ticket, user, startedWork, senderSideRole, isFirstAgentReply, duplicate: false, senderReadMarker, now, original };
        };
        const { savedMessage, ticket, user, startedWork, senderSideRole, isFirstAgentReply, duplicate, senderReadMarker, now, original } =
            await this.dataSource.transaction(store).catch((error: unknown) => {
                // The same request was committed while this one was running: run again to answer with its message.
                if (!clientRequestId || !isRepeatedRequest(error)) throw error;
                return this.dataSource.transaction(store);
            });

        const mentionMap = this.userRepo?.manager ? await this.mentionNames([savedMessage]) : new Map<string, string>();
        const messageWithSender = {
            ...presentInThread(savedMessage, original, mentionMap),
            sender: {
                id: user.id,
                fullName: user.fullName,
                role: user.role,
                avatarUrl: (user as any).avatarUrl ?? null,
            },
        };

        if (duplicate) return messageWithSender;
        // The reply moved the ticket from Open to In Progress; TV boards must show it.
        if (startedWork) {
            this.eventEmitter.emit('tv-board.ticket-changed', { siteId: (ticket as any).siteId });
        }
        // Viewers keep the ticket from chat events without reloading it, so a reply that changed the
        // ticket itself (status, first response, SLA start) announces that change on its own.
        if (startedWork) {
            this.eventsGateway.notifyStatusChange(ticketId, ticket.status, user.fullName, (ticket as any).siteId);
        } else if (isFirstAgentReply) {
            this.eventsGateway.notifyTicketUpdate(ticketId, { firstResponseAt: ticket.firstResponseAt }, (ticket as any).siteId);
        }

        // Notify frontend via WebSocket with full message data (post-commit)
        this.eventsGateway.notifyNewMessage(ticketId, messageWithSender);
        // Broadcast typing:stop to ensure no client retains ghost typing indicator
        this.eventsGateway.server.to(`ticket:${ticketId}`).emit('typing:stop', { ticketId });
        if (!isInternal) {
            // The reply moved the sender side's read marker: the other side's ticks turn read live.
            if (senderReadMarker && now) this.eventsGateway.notifyReadState(ticketId, { [senderReadMarker]: now });
            // Site room includes other requesters (or cross-site list listeners): never fire NEW_MESSAGE for internal notes.
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'NEW_MESSAGE', { ticketId });
        }

        // Emit Domain Event
        this.eventEmitter.emit(
            'ticket.replied',
            new TicketRepliedEvent(
                ticket.id,
                ticket.ticketNumber || ticket.id.split('-')[0],
                ticket.title,
                ticket.status,
                ticket.user.id,
                ticket.user.email,
                ticket.user.fullName,
                ticket.assignedTo?.id,
                savedMessage,
                user.id,
                user.fullName,
                senderSideRole,
                mentionedUserIds,
                ticket.createdById ?? undefined,
            ),
        );

        return messageWithSender;
    }

    /**
     * The message a reply answers, if it is one the sender may quote: same ticket, not a system
     * message, and (for the requester side) not an internal note. Anything else is ignored.
     */
    private async replyTarget(
        manager: import('typeorm').EntityManager,
        ticketId: string,
        replyToId: string | undefined,
        isHandler: boolean,
        isInternal: boolean,
    ): Promise<TicketMessage | null> {
        if (!replyToId) return null;
        const original = await manager.findOne(TicketMessage, { where: { id: replyToId }, relations: ['sender'] });
        if (!original || original.ticketId !== ticketId || original.isSystemMessage) return null;
        // An internal note is only ever linked from another internal note of the team.
        if (original.isInternal && (!isHandler || !isInternal)) return null;
        return original;
    }

    /**
     * Mark a ticket as read for the current viewing user or agent
     */
    async markAsRead(ticketId: string, userId: string, role?: string, userSiteId: string | null = null): Promise<void> {
        const now = new Date();
        if (!role || role === UserRole.USER) {
            await this.markRead(ticketId, userId, { userLastReadAt: now });
            return;
        }
        // Staff who requested/filed the ticket read the requester side; they clear
        // the team's unread marker only when they also handle the ticket.
        const ticket = await this.ticketRepo.findOne({
            where: { id: ticketId },
            relations: ['participants'],
            select: ['id', 'userId', 'createdById', 'handlingTeam', 'category', 'ticketType', 'siteId'],
        });
        if (!ticket) return;
        const isHandler = canAccessTicketObject({ role }, ticket) && canAccessTicketSite(role as UserRole, userSiteId, ticket.siteId);
        // The approver of a request flow reads like a requester, wherever the ticket is.
        const isRequesterStaff = isTicketRequesterSide(userId, ticket) || (!isHandler && await isRequestFlowApprover(this.ticketRepo.manager, ticketId, userId));
        const updateData = {
            ...(isHandler || !isRequesterStaff ? { agentLastReadAt: now } : {}),
            ...(isRequesterStaff ? { userLastReadAt: now } : {}),
        };

        await this.markRead(ticketId, userId, updateData);
    }

    /**
     * Advance each read marker only when there is something unread: opening the ticket page (and
     * every refresh of it) used to write the row on every single read.
     */
    private async markRead(ticketId: string, userId: string, markers: Partial<Pick<Ticket, 'userLastReadAt' | 'agentLastReadAt'>>): Promise<void> {
        const moved: { userLastReadAt?: Date; agentLastReadAt?: Date } = {};
        for (const [column, value] of Object.entries(markers) as [keyof typeof markers, Date][]) {
            if (await this.touchReadMarker(ticketId, column, value)) moved[column] = value;
        }
        // Chat read ticks follow the other side's marker live; nothing moved, nothing to tell.
        if (Object.keys(moved).length > 0) this.eventsGateway.notifyReadState(ticketId, moved);
        // iPop clears this person's chat notifications for the ticket (listeners skip tickets iPop can't
        // see, and the reporter skips people with nothing to clear). Emitted on every open, not only when a
        // marker moved: markers are per side, notifications are per person.
        this.eventEmitter.emit('ticket.read', { ticketId, userId });
    }

    /**
     * Reading a ticket is not a change to it: `repo.update()` would also bump the
     * @UpdateDateColumn (dashboards/reports treat `updatedAt` as activity time) and the
     * @VersionColumn (spurious optimistic-lock conflicts for whoever is editing it).
     */
    private async touchReadMarker(ticketId: string, column: 'userLastReadAt' | 'agentLastReadAt', at: Date): Promise<boolean> {
        const result = await this.ticketRepo
            .createQueryBuilder()
            .update(Ticket)
            .set({ [column]: at, updatedAt: () => '"updatedAt"', version: () => '"version"' })
            .where('id = :ticketId', { ticketId })
            .andWhere(`"lastMessageAt" IS NOT NULL AND ("${column}" IS NULL OR "lastMessageAt" > "${column}")`)
            .execute();
        return (result.affected ?? 0) > 0;
    }
}

import {
    Injectable,
    NotFoundException,
    ForbiddenException,
    BadRequestException,
    Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, DataSource } from 'typeorm';
import { Ticket, TicketStatus, TicketType } from '../entities/ticket.entity';
import { TicketParticipant } from '../entities/ticket-participant.entity';
import { TicketMessage } from '../entities/ticket-message.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { EventsGateway } from '../presentation/gateways/events.gateway';
import { NotificationService } from '../../notifications/notification.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { assertDraftVisible, readersOf } from '../utils/draft-visibility.util';
import { isOracleK2Category, isTicketRequesterSide } from '../utils/oracle-ticket-access.util';
import { resolveTicketViewerAccess } from './ticket-oracle-access';
import { TICKET_CLOSED_MESSAGE } from '../utils/resolution-deadline.util';
import { presentMessage } from '../utils/message-presenter.util';

/** Ticket detail path in the recipient's own portal; `/client` only admits USER. */
export const ticketLinkFor = (role: UserRole | undefined, ticketId: string): string =>
    role === UserRole.USER ? `/client/tickets/${ticketId}` : `/tickets/${ticketId}`;

@Injectable()
export class TicketParticipantService {
    private readonly logger = new Logger(TicketParticipantService.name);

    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(TicketParticipant)
        private readonly participantRepo: Repository<TicketParticipant>,
        @InjectRepository(TicketMessage)
        private readonly messageRepo: Repository<TicketMessage>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        private readonly dataSource: DataSource,
        private readonly eventsGateway: EventsGateway,
        private readonly notificationService: NotificationService,
    ) { }

    /**
     * Get all participants for a specific ticket
     */
    async getParticipants(
        ticketId: string,
        viewer?: { id?: string | null; role: UserRole | string; siteId?: string | null },
    ): Promise<TicketParticipant[]> {
        if (viewer) {
            const ticket = await this.ticketRepo.findOne({
                where: { id: ticketId },
                relations: ['participants'],
                select: ['id', 'userId', 'createdById', 'category', 'ticketType', 'handlingTeam', 'siteId'],
            });
            if (!ticket) {
                throw new NotFoundException('Tiket tidak ditemukan');
            }
            if (viewer.role === UserRole.USER && !isTicketRequesterSide(viewer.id, ticket)) {
                throw new ForbiddenException('Anda tidak memiliki izin melihat partisipan tiket ini');
            }
            resolveTicketViewerAccess(ticket, viewer);
            await assertDraftVisible(this.ticketRepo.manager, ticket, viewer);
        }

        const rows = await this.participantRepo.find({
            where: { ticketId },
            relations: ['user', 'user.department', 'invitedBy'],
            order: { joinedAt: 'ASC' },
        });
        return rows.map((p) => ({
            ...p,
            invitedBy: p.invitedBy ? { id: p.invitedBy.id, fullName: p.invitedBy.fullName } : null,
        })) as TicketParticipant[];
    }

    /**
     * Add multiple users to a ticket
     */
    async addParticipants(
        ticketId: string,
        userIds: string[],
        actorUserId: string,
        actorRole: UserRole,
        actorSiteId?: string | null,
    ): Promise<TicketParticipant[]> {
        if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
            throw new BadRequestException('Daftar userId tidak boleh kosong');
        }

        const ticket = await this.ticketRepo.findOne({
            where: { id: ticketId },
            relations: ['user', 'assignedTo', 'participants'],
        });

        if (!ticket) {
            throw new NotFoundException('Tiket tidak ditemukan');
        }

        if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
            throw new BadRequestException(TICKET_CLOSED_MESSAGE);
        }

        await assertDraftVisible(this.ticketRepo.manager, ticket, { id: actorUserId, role: actorRole, siteId: actorSiteId });
        const isOracle = isOracleK2Category(ticket.category, ticket.ticketType);
        const existingActorParticipant = ticket.participants?.some((p) => p.userId === actorUserId)
            || Boolean(await this.participantRepo.findOne({ where: { ticketId, userId: actorUserId } }));

        const isRequesterOrParticipant =
            ticket.userId === actorUserId || ticket.createdById === actorUserId || existingActorParticipant;
        const isAssignedPic = ticket.assignedTo?.id === actorUserId || (ticket as any).assignedToId === actorUserId;

        if (!isRequesterOrParticipant && !isAssignedPic) {
            if (actorRole === UserRole.USER) {
                throw new ForbiddenException('Anda tidak memiliki izin untuk menambahkan user ke tiket ini');
            }
            // Enforce both team scope and site isolation whenever site context exists.
            const effectiveSiteId = actorSiteId !== undefined || ticket.siteId ? (actorSiteId ?? null) : (ticket.siteId ?? null);
            if (actorSiteId !== undefined || ticket.siteId) {
                resolveTicketViewerAccess(ticket, { id: actorUserId, role: actorRole, siteId: effectiveSiteId });
            } else if (
                actorRole !== UserRole.ADMIN &&
                actorRole !== UserRole.MANAGER &&
                actorRole !== UserRole.AGENT &&
                actorRole !== UserRole.AGENT_ADMIN &&
                actorRole !== UserRole.AGENT_OPERATIONAL_SUPPORT &&
                actorRole !== UserRole.AGENT_ORACLE &&
                actorRole !== UserRole.AGENT_WEB_DEV &&
                actorRole !== UserRole.AGENT_MOBILE_DEV
            ) {
                throw new ForbiddenException('Anda tidak memiliki izin untuk menambahkan user ke tiket ini');
            }
        }

        const actor = await this.userRepo.findOne({ where: { id: actorUserId } });
        const actorName = actor?.fullName || 'User';

        // Load users to add
        const targetUsers = await this.userRepo.find({
            where: { id: In(userIds), isActive: true },
            relations: ['department'],
        });

        if (targetUsers.length === 0) {
            throw new BadRequestException('User tidak ditemukan atau tidak aktif');
        }

        // A participant reads the chat and is told of every message: on a draft only the people it is open to can be one.
        const readers = await readersOf(this.ticketRepo.manager, ticketId, targetUsers.map((u) => u.id));
        if (readers.length < targetUsers.length) {
            throw new ForbiddenException('Draf E-Form yang belum dikirim hanya dapat dibuka pemohon, pembuat, dan tim ICT. Undang orang lain setelah draf dikirim.');
        }

        const existingParticipants = await this.participantRepo.find({
            where: { ticketId },
            select: ['userId'],
        });
        const existingSet = new Set(existingParticipants.map((p) => p.userId));
        // Creator is implicitly part of the ticket
        if (ticket.userId) existingSet.add(ticket.userId);

        const newlyAddedUsers: User[] = [];
        const addedParticipants: TicketParticipant[] = [];
        const committedMessages: any[] = [];

        await this.dataSource.transaction(async (manager) => {
            for (const targetUser of targetUsers) {
                if (existingSet.has(targetUser.id)) {
                    continue; // Skip if already a participant or creator
                }

                const participant = manager.create(TicketParticipant, {
                    ticketId: ticket.id,
                    userId: targetUser.id,
                    invitedById: actorUserId,
                    role: 'PARTICIPANT',
                });
                const saved = await manager.save(TicketParticipant, participant);
                saved.user = targetUser;
                saved.invitedBy = actor;
                addedParticipants.push(saved);
                newlyAddedUsers.push(targetUser);
                existingSet.add(targetUser.id);

                // Insert System Message
                const systemMessage = manager.create(TicketMessage, {
                    ticketId: ticket.id,
                    senderId: actorUserId,
                    content: `${actorName} menambahkan ${targetUser.fullName} ke dalam tiket`,
                    isSystemMessage: true,
                    isInternal: false,
                    source: 'WEB',
                });
                const savedMsg = await manager.save(TicketMessage, systemMessage);
                committedMessages.push({
                    ...presentMessage(savedMsg),
                    sender: {
                        id: actor?.id || actorUserId,
                        fullName: actorName,
                        role: actorRole,
                        avatarUrl: (actor as any)?.avatarUrl ?? null,
                    },
                });
            }
        });

        // Broadcast system messages + participant events only AFTER transaction commits.
        for (const msgWithSender of committedMessages) {
            try {
                this.eventsGateway.notifyNewMessage(ticketId, msgWithSender);
                this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'NEW_MESSAGE', { ticketId });
            } catch (err) {
                this.logger.error(`Error broadcasting participant message: ${err}`);
            }
        }

        // Broadcast participant added event and in-app notifications
        for (const addedUser of newlyAddedUsers) {
            try {
                this.eventsGateway.server.to(`ticket:${ticketId}`).emit('ticket:participant_added', {
                    ticketId,
                    user: {
                        id: addedUser.id,
                        fullName: addedUser.fullName,
                        department: addedUser.department ? { name: addedUser.department.name } : undefined,
                    },
                    addedBy: {
                        id: actorUserId,
                        fullName: actorName,
                    },
                });

                // Send In-App Notification to the invited user
                if (addedUser.id !== actorUserId) {
                    const notifTitle = isOracle
                        ? 'Anda Ditambahkan ke Tiket Oracle'
                        : 'Anda Ditambahkan ke Tiket IT Support';
                    await this.notificationService.create({
                        userId: addedUser.id,
                        type: NotificationType.TICKET_CREATED,
                        title: notifTitle,
                        message: `${actorName} mengundang Anda ke tiket #${ticket.ticketNumber || ticket.id.slice(0, 8)}: ${ticket.title}`,
                        ticketId: ticket.id,
                        link: ticketLinkFor(addedUser.role, ticket.id),
                    });
                }
            } catch (err) {
                this.logger.error(`Error sending participant added notification: ${err}`);
            }
        }

        // Emit list refresh for connected clients (never emit raw ticket entity relations).
        try {
            this.eventsGateway.server.to(`ticket:${ticketId}`).emit('ticket:updated', { ticketId });
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'ticket:updated', { ticketId });
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'tickets:listUpdated', { ticketId });
        } catch (err) {
            this.logger.error(`Error emitting ticket list update: ${err}`);
        }

        return this.getParticipants(ticketId);
    }

    /**
     * Remove a participant from a ticket.
     * Restriction: Handling IT Support/Dev Staff (or Admin) can remove participants.
     */
    async removeParticipant(
        ticketId: string,
        targetUserId: string,
        actorUserId: string,
        actorRole: UserRole,
        actorSiteId?: string | null,
    ): Promise<{ success: boolean; message: string }> {
        const ticket = await this.ticketRepo.findOne({
            where: { id: ticketId },
            relations: ['assignedTo', 'participants'],
        });

        if (!ticket) {
            throw new NotFoundException('Tiket tidak ditemukan');
        }

        if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
            throw new BadRequestException(TICKET_CLOSED_MESSAGE);
        }

        const isAssignedPic = ticket.assignedTo?.id === actorUserId || (ticket as any).assignedToId === actorUserId;
        const isStaffRole =
            actorRole === UserRole.ADMIN ||
            actorRole === UserRole.MANAGER ||
            actorRole === UserRole.AGENT ||
            actorRole === UserRole.AGENT_ADMIN ||
            actorRole === UserRole.AGENT_OPERATIONAL_SUPPORT ||
            actorRole === UserRole.AGENT_ORACLE ||
            actorRole === UserRole.AGENT_WEB_DEV ||
            actorRole === UserRole.AGENT_MOBILE_DEV;

        if (!isStaffRole && !isAssignedPic) {
            throw new ForbiddenException('Khusus Tim IT Support dan Admin yang dapat menghapus partisipan dari tiket');
        }

        await assertDraftVisible(this.ticketRepo.manager, ticket, { id: actorUserId, role: actorRole, siteId: actorSiteId });
        if (!isAssignedPic && (actorSiteId !== undefined || ticket.siteId)) {
            const access = resolveTicketViewerAccess(ticket, {
                id: actorUserId,
                role: actorRole,
                siteId: actorSiteId ?? null,
            });
            if (access !== 'handler') {
                throw new ForbiddenException('Khusus Tim IT Support dan Admin yang dapat menghapus partisipan dari tiket');
            }
        }

        if (ticket.userId === targetUserId) {
            throw new BadRequestException('Pembuat tiket (Creator) tidak dapat dihapus dari tiket');
        }

        const participant = await this.participantRepo.findOne({
            where: { ticketId, userId: targetUserId },
            relations: ['user'],
        });

        if (!participant) {
            throw new NotFoundException('Partisipan tidak ditemukan pada tiket ini');
        }

        const actor = await this.userRepo.findOne({ where: { id: actorUserId } });
        const actorName = actor?.fullName || 'Agent';
        const targetName = participant.user?.fullName || 'User';

        const committedMessage = await this.dataSource.transaction(async (manager) => {
            await manager.delete(TicketParticipant, { id: participant.id });

            // Create System Message
            const systemMessage = manager.create(TicketMessage, {
                ticketId: ticket.id,
                senderId: actorUserId,
                content: `${actorName} mengeluarkan ${targetName} dari tiket`,
                isSystemMessage: true,
                isInternal: false,
                source: 'WEB',
            });
            const savedMsg = await manager.save(TicketMessage, systemMessage);

            return {
                ...presentMessage(savedMsg),
                sender: {
                    id: actor?.id || actorUserId,
                    fullName: actorName,
                    role: actorRole,
                    avatarUrl: (actor as any)?.avatarUrl ?? null,
                },
            };
        });

        // Evict removed user from active ticket sockets unless they remain handler/creator.
        try {
            await this.eventsGateway.evictUserFromTicket?.(ticketId, targetUserId);
        } catch (err) {
            this.logger.warn(`Failed to evict removed user ${targetUserId} from ticket room: ${err}`);
        }

        // Broadcast removal & system message AFTER commit.
        try {
            this.eventsGateway.notifyNewMessage(ticketId, committedMessage);
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'NEW_MESSAGE', { ticketId });
            this.eventsGateway.server.to(`ticket:${ticketId}`).emit('ticket:participant_removed', {
                ticketId,
                userId: targetUserId,
                removedBy: {
                    id: actorUserId,
                    fullName: actorName,
                },
            });
            this.eventsGateway.server.to(`ticket:${ticketId}`).emit('ticket:updated', { ticketId });
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'ticket:updated', { ticketId });
            this.eventsGateway.emitToTicketAudience((ticket as any).siteId, 'tickets:listUpdated', { ticketId });
        } catch (err) {
            this.logger.error(`Error emitting participant removed event: ${err}`);
        }

        return {
            success: true,
            message: `Partisipan ${targetName} berhasil dikeluarkan dari tiket`,
        };
    }

    /**
     * Check if a given user is either the creator or a registered participant of a ticket
     */
    async isUserParticipant(ticketId: string, userId: string): Promise<boolean> {
        const count = await this.participantRepo.count({
            where: { ticketId, userId },
        });
        return count > 0;
    }
}

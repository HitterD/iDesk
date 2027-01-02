import {
    WebSocketGateway,
    WebSocketServer,
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    SubscribeMessage,
    MessageBody,
    ConnectedSocket,
} from '@nestjs/websockets';
import { Logger, Optional } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { RateLimiter } from '../../../../shared/core/utils/rate-limiter';
import { UserRole } from '../../../users/enums/user-role.enum';
import { isUUID } from 'class-validator';
import { Ticket } from '../../entities/ticket.entity';
import { TicketRepository } from '../../repositories/ticket.repository';
import { canAccessDraft } from '../../../request-flow/domain/eform-delegation';
import { resolveTicketViewerAccess, TicketViewerAccess } from '../../services/ticket-oracle-access';
import { isTicketRequesterSide } from '../../utils/oracle-ticket-access.util';
import { extractClientIp } from '../../../../shared/security/client-ip';
import { buildWsCorsOrigin } from '../../../../shared/security/ws-origin';
import { isCrossSiteRole } from '../../utils/site-access.util';
import { TicketNoteAccessService } from '../../notes/ticket-note-access.service';

const ACCESS_COOKIE_NAME = 'access_token';
/** Room for roles that see tickets from every site, so site-scoped ticket events still reach them. */
export const TICKET_CROSS_SITE_ROOM = 'tickets:cross-site';
/** Ticket room for everyone except requesters; internal notes are only pushed here. */
export const ticketStaffRoom = (ticketId: string): string => `ticket:${ticketId}:staff`;
/** Active viewer room for an open Catatan Internal note workspace. */
export const ticketNoteRoom = (noteId: string): string => `ticket-note:${noteId}`;

/** Inbound events per socket per minute. Keyed per socket, so one abuser cannot lock out an office. */
const MAX_MESSAGES_PER_WINDOW = 60;
const RATE_LIMIT_WINDOW_MS = 60000;

/**
 * Extract a cookie value from a raw `Cookie` header.
 * Mirrors the HTTP-side extractor in jwt.strategy.ts without pulling in a
 * transitive dependency that is not declared in package.json.
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
    if (!header) return undefined;
    for (const part of header.split(';')) {
        const separator = part.indexOf('=');
        if (separator === -1) continue;
        if (part.slice(0, separator).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(separator + 1).trim()) || undefined;
        } catch {
            return part.slice(separator + 1).trim() || undefined;
        }
    }
    return undefined;
}

/**
 * Client IP of a socket.io handshake, by the same hop rule as HTTP `request.ip`.
 * TRUST_PROXY=false ignores forwarding headers (directly exposed deployment).
 */
export function resolveClientIp(handshake: { address?: string; headers?: Record<string, unknown> }): string {
    const trustsProxy = process.env.TRUST_PROXY === 'true';
    return extractClientIp(trustsProxy ? handshake : { address: handshake.address });
}

export function buildCorsOrigin() {
    return buildWsCorsOrigin();
}

@WebSocketGateway({
    cors: { origin: buildCorsOrigin(), credentials: true },
})
export class EventsGateway
    implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server: Server;
    private logger: Logger = new Logger('EventsGateway');
    // Map to store socketId -> userId
    private connectedUsers: Map<string, string> = new Map();

    // Rate limiters for connection abuse prevention
    private messageLimiter = new RateLimiter(MAX_MESSAGES_PER_WINDOW, RATE_LIMIT_WINDOW_MS);

    constructor(
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
        private readonly ticketRepository: TicketRepository,
        @Optional() private readonly noteAccess?: TicketNoteAccessService,
    ) {
        // Clean up rate limiter entries periodically
        // RateLimiter cleanup occurs on demand; gateway must not keep Jest/process alive.
    }

    afterInit(server: Server) {
        this.logger.log('EventsGateway Initialized with rate limiting');
    }

    handleDisconnect(client: Socket) {
        // Release the per-socket message budget so the map does not grow unbounded.
        this.messageLimiter.reset(client.id);
        const userId = this.connectedUsers.get(client.id);
        if (userId) {
            this.connectedUsers.delete(client.id);
            // Check if user has other active connections
            const isStillOnline = this.isUserOnline(userId);
            if (!isStillOnline) {
                this.server.emit('user:offline', { userId });
                this.logger.log(`User offline: ${userId}`);
            }
        }
        this.logger.log(`Client disconnected: ${client.id}`);
    }

    handleConnection(client: Socket) {
        try {
            // Browsers cannot set headers on a WebSocket handshake, so the HttpOnly
            // access_token cookie is the primary credential for in-app clients.
            const token = readCookie(client.handshake.headers?.cookie, ACCESS_COOKIE_NAME)
                || client.handshake.auth?.token
                || client.handshake.headers?.authorization?.split(' ')[1]
                || client.handshake.query?.token;
            if (!token) throw new Error('Missing token');
            const payload = this.jwtService.verify<{
                sub: string;
                role: UserRole;
                fullName?: string;
                type?: string;
                siteId?: string | null;
            }>(token, {
                secret: this.configService.get('JWT_SECRET'),
            });
            if (!payload.sub || !payload.role) throw new Error('Invalid claims');
            if (payload.type && payload.type !== 'access') throw new Error('Invalid token type');
            client.data.userId = payload.sub;
            client.data.role = payload.role;
            client.data.fullName = payload.fullName;
            client.data.clientIp = resolveClientIp(client.handshake);
            // Multi-site: carry caller's site and join a per-site room for staff only,
            // so site-wide requester events never cross to other end-users at that site.
            client.data.siteId = payload.siteId ?? null;
            if (payload.siteId && payload.role !== UserRole.USER) {
                client.join(`site:${payload.siteId}`);
            }
            const wasOnline = this.isUserOnline(payload.sub);
            this.connectedUsers.set(client.id, payload.sub);
            client.join(`user:${payload.sub}`);
            if (isCrossSiteRole(payload.role)) {
                client.join(TICKET_CROSS_SITE_ROOM);
            }
            // Mirror handleDisconnect: one event per user, not per tab.
            if (!wasOnline) {
                this.server.emit('user:online', { userId: payload.sub });
            }
        } catch {
            this.logger.warn(`Rejected unauthenticated socket ${client.id}`);
            client.disconnect(true);
        }
    }

    private isUserOnline(userId: string): boolean {
        for (const connectedUserId of this.connectedUsers.values()) {
            if (connectedUserId === userId) return true;
        }
        return false;
    }

    /**
     * Helper to check message rate limit.
     * Keyed per socket so one noisy client cannot exhaust the budget of everyone
     * sharing its NAT or reverse-proxy address.
     * @returns true if allowed, false if rate limited
     */
    private checkMessageRateLimit(client: Socket): boolean {
        if (!this.messageLimiter.isAllowed(client.id)) {
            this.logger.warn(`Message rate limit exceeded for socket: ${client.id}`);
            client.emit('error', { message: 'Message rate limit exceeded. Slow down.' });
            return false;
        }

        return true;
    }


    @SubscribeMessage('identify')
    handleIdentify(@ConnectedSocket() client: Socket, @MessageBody() userId?: string) {
        const authenticatedUserId = client.data.userId as string | undefined;
        if (!authenticatedUserId || (userId && userId !== authenticatedUserId)) {
            return { status: 'error', message: 'Unauthorized' };
        }
        if (!this.checkMessageRateLimit(client)) {
            return { status: 'error', message: 'Rate limited' };
        }
        const onlineUserIds = Array.from(new Set(this.connectedUsers.values()));
        client.emit('users:online', onlineUserIds);
        return { status: 'ok', userId: authenticatedUserId };
    }

    @SubscribeMessage('typing:start')
    handleTypingStart(@ConnectedSocket() client: Socket, @MessageBody() data: { ticketId?: unknown; user?: unknown }) {
        const ticketId = this.authorizedTypingTicket(client, data?.ticketId);
        if (!ticketId) return { status: 'error', message: 'Forbidden' };
        client.to(`ticket:${ticketId}`).emit('typing:start', {
            ticketId,
            user: { fullName: client.data.fullName || 'User' },
            socketId: client.id,
        });
        return { status: 'ok' };
    }

    @SubscribeMessage('typing:stop')
    handleTypingStop(@ConnectedSocket() client: Socket, @MessageBody() data: { ticketId?: unknown }) {
        const ticketId = this.authorizedTypingTicket(client, data?.ticketId);
        if (!ticketId) return { status: 'error', message: 'Forbidden' };
        client.to(`ticket:${ticketId}`).emit('typing:stop', {
            ticketId,
            socketId: client.id,
        });
        return { status: 'ok' };
    }

    private authorizedTypingTicket(client: Socket, rawTicketId: unknown): string | undefined {
        if (typeof rawTicketId !== 'string' || !rawTicketId.trim() || !client.data.userId) return undefined;
        const ticketId = rawTicketId.trim();
        return client.rooms?.has(`ticket:${ticketId}`) ? ticketId : undefined;
    }

    // Join a ticket room for real-time updates
    @SubscribeMessage('join:ticket')
    async handleJoinTicket(@ConnectedSocket() client: Socket, @MessageBody() ticketId: string) {
        const userId = client.data.userId as string | undefined;
        const role = client.data.role as UserRole | undefined;
        if (!userId || !ticketId || !role) return { status: 'error', message: 'Unauthorized' };
        if (!isUUID(ticketId)) return { status: 'error', message: 'Invalid ticket ID format' };
        // Throttled before the DB round-trip: this handler is the only one that queries.
        if (!this.checkMessageRateLimit(client)) return { status: 'error', message: 'Rate limited' };
        const ticket = await this.ticketRepository.findById(ticketId, ['participants']);
        if (!ticket) return { status: 'error', message: 'Not found' };
        if (role === UserRole.USER && !isTicketRequesterSide(userId, ticket)) return { status: 'error', message: 'Forbidden' };
        const viewer = { id: userId, role, siteId: (client.data.siteId as string | null) ?? null };
        let access: TicketViewerAccess;
        try {
            access = resolveTicketViewerAccess(ticket, viewer);
        } catch {
            return { status: 'error', message: 'Forbidden' };
        }
        if (await this.ticketRepository.isDraftHiddenFrom(ticket, viewer)) return { status: 'error', message: 'Forbidden' };
        client.join(`ticket:${ticketId}`);
        // Internal notes go to the staff room: handlers only.
        if (access === 'handler') client.join(ticketStaffRoom(ticketId));
        // It may have become a draft between the check and the join, when `pruneDraftRoom` did not see this socket yet.
        if (await this.ticketRepository.isDraftHiddenFrom(ticket, viewer)) {
            client.leave(`ticket:${ticketId}`);
            client.leave(ticketStaffRoom(ticketId));
            return { status: 'error', message: 'Forbidden' };
        }
        return { status: 'ok', room: `ticket:${ticketId}` };
    }

    /** True when any of the user's connected tabs has this room open. */
    private async isUserInRoom(userId: string, room: string): Promise<boolean> {
        if (!this.server?.in) return false;
        const sockets = await this.server.in(`user:${userId}`).fetchSockets();
        return sockets.some((socket) => socket.rooms.has(room));
    }

    /** True when any of the user's connected tabs has this ticket open (joined its room). */
    async isViewingTicket(userId: string, ticketId: string): Promise<boolean> {
        return this.isUserInRoom(userId, `ticket:${ticketId}`);
    }

    /** True when any of the user's connected tabs currently has this note open in the drawer. */
    async isViewingNote(userId: string, noteId: string): Promise<boolean> {
        return this.isUserInRoom(userId, ticketNoteRoom(noteId));
    }

    @SubscribeMessage('join:ticket-note')
    async handleJoinTicketNote(@ConnectedSocket() client: Socket, @MessageBody() noteId: string) {
        const userId = client.data.userId as string | undefined;
        if (!userId || !noteId) return { status: 'error', message: 'Unauthorized' };
        if (!isUUID(noteId)) return { status: 'error', message: 'Invalid note ID format' };
        if (!this.checkMessageRateLimit(client)) return { status: 'error', message: 'Rate limited' };
        if (this.noteAccess) {
            try {
                await this.noteAccess.assertMember(noteId, userId);
            } catch {
                return { status: 'error', message: 'Forbidden' };
            }
        }
        client.join(ticketNoteRoom(noteId));
        return { status: 'ok', room: ticketNoteRoom(noteId) };
    }

    @SubscribeMessage('leave:ticket-note')
    handleLeaveTicketNote(@ConnectedSocket() client: Socket, @MessageBody() noteId: string) {
        if (!client.data.userId || !noteId) return { status: 'error', message: 'Unauthorized' };
        client.leave(ticketNoteRoom(noteId));
        return { status: 'ok', room: ticketNoteRoom(noteId) };
    }

    /** Remove all sockets of a specific user from a ticket's chat & staff rooms (e.g. participant removed). */
    async evictUserFromTicket(ticketId: string, userId: string): Promise<void> {
        if (!this.server?.in) return;
        const sockets = await this.server.in(`user:${userId}`).fetchSockets();
        for (const s of sockets) {
            s.leave(`ticket:${ticketId}`);
            s.leave(ticketStaffRoom(ticketId));
        }
    }

    /** Re-evaluate connected ticket-room sockets after a forward so former handlers lose access immediately. */
    async pruneTicketRooms(ticket: Pick<Ticket, 'id' | 'category' | 'ticketType' | 'handlingTeam' | 'siteId' | 'userId' | 'createdById' | 'participants'>): Promise<void> {
        if (!this.server?.in) return;
        const sockets = await this.server.in(`ticket:${ticket.id}`).fetchSockets();
        for (const s of sockets) {
            const userId = s.data?.userId as string | undefined;
            const role = s.data?.role as UserRole | undefined;
            const siteId = (s.data?.siteId as string | null) ?? null;
            if (!userId || !role) continue;
            if (role === UserRole.USER && !isTicketRequesterSide(userId, ticket)) {
                s.leave(`ticket:${ticket.id}`);
                s.leave(ticketStaffRoom(ticket.id));
                continue;
            }
            try {
                const access = resolveTicketViewerAccess(ticket, { id: userId, role, siteId });
                if (access !== 'handler') {
                    s.leave(ticketStaffRoom(ticket.id));
                }
            } catch {
                s.leave(`ticket:${ticket.id}`);
                s.leave(ticketStaffRoom(ticket.id));
            }
        }
    }

    /**
     * Takes everyone a draft is closed to out of its chat rooms. Called before a request step is published, because an
     * edit can turn a request people were reading into a draft again.
     */
    async pruneDraftRoom(ticket: Pick<Ticket, 'id' | 'siteId' | 'userId' | 'createdById'>): Promise<void> {
        if (!this.server?.in || !(await this.ticketRepository.hasUnsubmittedDraft(ticket.id))) return;
        const draft = { requesterId: ticket.userId, createdById: ticket.createdById, siteId: ticket.siteId };
        for (const s of await this.server.in(`ticket:${ticket.id}`).fetchSockets()) {
            if (canAccessDraft({ userId: s.data?.userId, role: s.data?.role, siteId: s.data?.siteId ?? null }, draft)) continue;
            s.leave(`ticket:${ticket.id}`);
            s.leave(ticketStaffRoom(ticket.id));
        }
    }

    // Leave a ticket room
    @SubscribeMessage('leave:ticket')
    handleLeaveTicket(@ConnectedSocket() client: Socket, @MessageBody() ticketId: string) {
        if (!client.data.userId || !ticketId) return { status: 'error', message: 'Unauthorized' };
        client.leave(`ticket:${ticketId}`);
        client.leave(ticketStaffRoom(ticketId));
        return { status: 'ok', room: `ticket:${ticketId}` };
    }

    // Notify about ticket update — site-isolated: ticket subscribers + that site only.
    notifyTicketUpdate(ticketId: string, data: any, siteId?: string | null) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:updated', { ticketId, ...data });
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('ticket:updated', { ticketId, ...data });
        }
    }

    /**
     * Emit a ticket event only to clients allowed to see that ticket: its site room
     * plus cross-site roles. Replaces global broadcasts that woke every connected client.
     */
    emitToTicketAudience(siteId: string | null | undefined, event: string, data?: unknown) {
        const rooms = siteId ? [`site:${siteId}`, TICKET_CROSS_SITE_ROOM] : [TICKET_CROSS_SITE_ROOM];
        this.server.to(rooms).emit(event, data);
    }

    // Notify about new message in a ticket
    notifyNewMessage(ticketId: string, message: any) {
        // Internal notes are hidden from requesters over REST, so they must not be pushed to them either.
        const room = message?.isInternal ? ticketStaffRoom(ticketId) : `ticket:${ticketId}`;
        this.server.to(room).emit('ticket:newMessage', { ticketId, message });
        this.logger.log(`Emitted new message to ticket:${ticketId}`);
    }

    /**
     * The pinned bar changed. Staff receive every pin; the ticket room (requester side) only pins of
     * public messages. Staff sockets are in both rooms, so the staff list arrives last and wins.
     */
    notifyPinsChanged(ticketId: string, pins: Array<{ isInternal: boolean }>) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:pinsChanged', { ticketId, pins: pins.filter((p) => !p.isInternal) });
        this.server.to(ticketStaffRoom(ticketId)).emit('ticket:pinsChanged', { ticketId, pins });
    }

    /** New reaction totals of one message; internal ones only reach the staff room. */
    notifyReactionsChanged(ticketId: string, messageId: string, isInternal: boolean, reactions: unknown[]) {
        const room = isInternal ? ticketStaffRoom(ticketId) : `ticket:${ticketId}`;
        this.server.to(room).emit('ticket:reactionsChanged', { ticketId, messageId, reactions });
    }

    /** An edited or deleted chat message, already presented (a deleted one carries no text or files). */
    notifyMessageUpdated(ticketId: string, message: { id: string; isInternal?: boolean }) {
        const room = message?.isInternal ? ticketStaffRoom(ticketId) : `ticket:${ticketId}`;
        this.server.to(room).emit('ticket:messageUpdated', { ticketId, message });
    }

    /** Read markers drive the chat's read ticks; both sides of the ticket room see them, internal or not. */
    notifyReadState(ticketId: string, markers: { userLastReadAt?: Date; agentLastReadAt?: Date }) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:readStateChanged', { ticketId, ...markers });
    }

    // Notify about ticket status change — site-isolated.
    notifyStatusChange(ticketId: string, status: string, updatedBy: string, siteId?: string | null) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:statusChanged', { ticketId, status, updatedBy });
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('tickets:statusChanged', { ticketId, status });
        }
    }

    // Notify about ticket reassignment — site-isolated.
    notifyTicketAssigned(ticketId: string, assigneeId: string, siteId?: string | null) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:assigned', { ticketId, assigneeId });
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('ticket:assigned', { ticketId, assigneeId });
            this.server.to(`user:${assigneeId}`).emit('ticket:assigned', { ticketId, assigneeId });
        }
    }

    // Notify about ticket priority change — site-isolated.
    notifyPriorityChanged(ticketId: string, priority: string, siteId?: string | null) {
        this.server.to(`ticket:${ticketId}`).emit('ticket:priority_changed', { ticketId, priority });
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('ticket:priority_changed', { ticketId, priority });
        }
    }

    // Notify ticket list refresh — site-isolated (no global fan-out).
    notifyTicketListUpdate(siteId?: string | null) {
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('tickets:listUpdated');
        }
    }

    // Notify about new ticket — site-isolated: only that site's room receives payload with ticket data.
    notifyNewTicket(ticket: any) {
        const siteId = (ticket as any)?.siteId ?? null;
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('ticket:created', ticket);
            this.server.to(`site:${siteId}`).emit('tickets:listUpdated');
        }
        this.logger.log(`Emitted new ticket: ${ticket.id}` + (siteId ? ` to site:${siteId}` : ' (no site — no WS fan-out)'));
    }

    // Notify dashboard stats refresh — site-isolated.
    notifyDashboardStatsUpdate(siteId?: string | null) {
        if (siteId) {
            this.server.to(`site:${siteId}`).emit('dashboard:stats:update');
        }
        this.logger.log('Emitted dashboard stats update' + (siteId ? ` to site:${siteId}` : ' (no site — no WS fan-out)'));
    }

    // Join admin/agent notification room
    @SubscribeMessage('join:admin')
    handleJoinAdmin(@ConnectedSocket() client: Socket) {
        const role = client.data.role as UserRole | undefined;
        if (![UserRole.ADMIN, UserRole.AGENT, UserRole.MANAGER].includes(role as UserRole)) {
            return { status: 'error', message: 'Forbidden' };
        }
        client.join('admin:notifications');
        return { status: 'ok', room: 'admin:notifications' };
    }

    // Notify admins about important events
    notifyAdmins(event: string, data: any) {
        this.server.to('admin:notifications').emit(event, data);
    }

    // Notify about knowledge base article views & engagement in real-time
    notifyKBArticleView(articleId: string, viewCount: number, viewer?: any) {
        if (this.server) {
            this.server.emit('kb:article:viewed', { articleId, viewCount, viewer });
        }
    }

    notifyKBArticleHelpful(articleId: string, helpfulCount: number) {
        if (this.server) {
            this.server.emit('kb:article:helpful', { articleId, helpfulCount });
        }
    }
}

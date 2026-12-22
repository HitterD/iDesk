import {
    WebSocketGateway,
    WebSocketServer,
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    SubscribeMessage,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { buildWsCorsOrigin } from '../../../shared/security/ws-origin';
import { readCookie } from '../../ticketing/presentation/gateways/events.gateway';

const ACCESS_COOKIE_NAME = 'access_token';

/**
 * WebSocket Gateway for real-time Zoom calendar updates
 * Handles room-based subscriptions per Zoom account. Only signed-in users may connect.
 */
@WebSocketGateway({
    namespace: '/zoom',
    cors: { origin: buildWsCorsOrigin(), credentials: true },
})
export class ZoomGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer() server: Server;
    private logger = new Logger('ZoomGateway');

    constructor(
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
    ) { }

    afterInit(server: Server) {
        this.logger.log('Zoom WebSocket Gateway initialized');
    }

    handleConnection(client: Socket) {
        try {
            const token = readCookie(client.handshake.headers?.cookie, ACCESS_COOKIE_NAME);
            if (!token) throw new Error('Missing token');
            const payload = this.jwtService.verify<{ sub?: string; type?: string }>(token, {
                secret: this.configService.get('JWT_SECRET'),
            });
            if (!payload.sub) throw new Error('Invalid claims');
            if (payload.type && payload.type !== 'access') throw new Error('Invalid token type');
            client.data.userId = payload.sub;
            this.logger.log(`Client connected: ${client.id}`);
        } catch {
            this.logger.warn(`Rejected unauthenticated Zoom socket ${client.id}`);
            client.disconnect(true);
        }
    }

    handleDisconnect(client: Socket) {
        this.logger.log(`Client disconnected: ${client.id}`);
    }

    /**
     * Client subscribes to a specific Zoom account's calendar updates
     */
    @SubscribeMessage('subscribe:account')
    handleSubscribeAccount(client: Socket, accountId: string) {
        if (!client.data.userId) return { success: false };
        client.join(`zoom:account:${accountId}`);
        this.logger.debug(`Client ${client.id} subscribed to account ${accountId}`);
        return { success: true, room: `zoom:account:${accountId}` };
    }

    /**
     * Client unsubscribes from a Zoom account
     */
    @SubscribeMessage('unsubscribe:account')
    handleUnsubscribeAccount(client: Socket, accountId: string) {
        client.leave(`zoom:account:${accountId}`);
        this.logger.debug(`Client ${client.id} unsubscribed from account ${accountId}`);
        return { success: true };
    }

    /**
     * Broadcast booking created event to all clients watching the account
     */
    emitBookingCreated(accountId: string, booking: any) {
        if (!this.server) return;
        this.server.to(`zoom:account:${accountId}`).emit('booking:created', booking);
        this.server.emit('calendar:updated', { accountId, action: 'created' });
    }

    /**
     * Broadcast booking cancelled event
     */
    emitBookingCancelled(accountId: string, bookingId: string, reason?: string) {
        if (!this.server) return;
        this.server.to(`zoom:account:${accountId}`).emit('booking:cancelled', { bookingId, reason });
        this.server.emit('calendar:updated', { accountId, action: 'cancelled' });
    }

    /**
     * Broadcast booking updated event
     */
    emitBookingUpdated(accountId: string, booking: any) {
        if (!this.server) return;
        this.server.to(`zoom:account:${accountId}`).emit('booking:updated', booking);
        this.server.emit('calendar:updated', { accountId, action: 'updated' });
    }

    /**
     * Broadcast settings changed (blocked dates, working hours)
     */
    emitSettingsChanged() {
        if (!this.server) return;
        this.server.emit('settings:updated', { timestamp: new Date().toISOString() });
    }

    /**
     * Broadcast sync completed event
     */
    emitSyncCompleted(updatedCount: number) {
        if (!this.server) return;
        this.server.emit('sync:completed', { updatedCount, timestamp: new Date().toISOString() });
    }
}

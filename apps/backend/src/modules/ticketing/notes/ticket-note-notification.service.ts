import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { NotificationCenterService } from '../../notifications/notification-center.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { DeliveryChannel } from '../../notifications/entities/notification-log.entity';
import { EventsGateway } from '../presentation/gateways/events.gateway';
import { TicketNote } from './entities/ticket-note.entity';
import { TicketNoteMember } from './entities/ticket-note-member.entity';
import { NoteDeliveryKind, TicketNoteDelivery } from './entities/ticket-note-delivery.entity';
import { TicketNoteAccessService } from './ticket-note-access.service';

@Injectable()
export class TicketNoteNotificationService {
    private readonly logger = new Logger(TicketNoteNotificationService.name);
    private running = false;
    constructor(private readonly source: DataSource, private readonly access: TicketNoteAccessService,
        @Optional() private readonly center?: NotificationCenterService, @Optional() private readonly gateway?: EventsGateway) {}

    async enqueue(manager: EntityManager, note: TicketNote, actorId: string, kind: NoteDeliveryKind, mentions: string[] = [], only?: string[]) {
        const members = await manager.find(TicketNoteMember, { where: { noteId: note.id } });
        const eventId = randomUUID();
        for (const member of members) {
            if (member.userId === actorId || (only && !only.includes(member.userId))) continue;
            await manager.save(TicketNoteDelivery, manager.create(TicketNoteDelivery, {
                eventId, noteId: note.id, recipientId: member.userId, sequence: note.eventSequence,
                kind: mentions.includes(member.userId) ? 'MENTION' : kind,
                dedupKey: `${eventId}:${member.userId}`, state: 'PENDING', attemptCount: 0,
            }));
        }
    }

    /** Live refresh for metadata edits (e.g. title) that must not create a notification row. */
    async refreshMembers(note: TicketNote, actorId: string): Promise<void> {
        const members = await this.source.manager.find(TicketNoteMember, { where: { noteId: note.id } });
        for (const member of members) {
            if (member.userId !== actorId) this.emitNoteRefresh(member.userId, note);
        }
    }

    @Cron('*/10 * * * * *')
    async flush(): Promise<void> {
        if (this.running || !this.center) return;
        this.running = true;
        try {
            // Postgres returns [rows, affectedCount] for UPDATE ... RETURNING.
            const claimed = await this.source.transaction(manager => manager.query(`
                WITH pending AS (
                    SELECT id FROM ticket_note_deliveries
                    WHERE (state = 'PENDING' OR (state = 'PROCESSING' AND "claimedAt" < now() - interval '5 minutes'))
                        AND "attemptCount" < 5 ORDER BY "createdAt" LIMIT 50 FOR UPDATE SKIP LOCKED
                ) UPDATE ticket_note_deliveries d SET state = 'PROCESSING', "claimedAt" = now(),
                    "attemptCount" = "attemptCount" + 1 FROM pending WHERE d.id = pending.id RETURNING d.*`));
            const pending: TicketNoteDelivery[] = Array.isArray(claimed[0]) ? claimed[0] : claimed;
            for (const delivery of pending) {
                try { await this.deliver(delivery); }
                catch (error) {
                    await this.source.manager.save(TicketNoteDelivery, { ...delivery,
                        state: delivery.attemptCount >= 5 ? 'FAILED' : 'PENDING' });
                    this.logger.warn(`Private note delivery failed: ${(error as Error).message}`);
                }
            }
        } finally { this.running = false; }
    }

    async deliver(delivery: TicketNoteDelivery): Promise<void> {
        let note: TicketNote;
        let member: TicketNoteMember;
        try { ({ note, member } = await this.access.assertMember(delivery.noteId, delivery.recipientId)); }
        catch (error) {
            if (!(error instanceof NotFoundException)) throw error;
            await this.source.manager.save(TicketNoteDelivery, { ...delivery, state: 'CANCELLED' });
            return;
        }
        if (!this.center) return;
        const viewingNote = Boolean(await this.gateway?.isViewingNote?.(delivery.recipientId, note.id));
        if (viewingNote || this.isAlreadyRead(delivery, member)) {
            await this.source.manager.save(TicketNoteDelivery, {
                ...delivery, notificationId: null, state: 'SENT', attemptCount: delivery.attemptCount,
            });
            this.emitNoteRefresh(delivery.recipientId, note);
            return;
        }
        await this.source.manager.save(TicketNoteDelivery, { ...delivery, notificationId: delivery.id });
        const notification = await this.center.send({
            id: delivery.id,
            userId: delivery.recipientId,
            type: NotificationType.TICKET_NOTE,
            title: 'Catatan internal',
            message: this.formatNoteMessage(delivery, note, member),
            referenceId: note.id,
            link: `/tickets/${note.ticketId}?noteId=${note.id}`,
            groupUnread: true,
            viewingTicketId: note.ticketId,
            pushTag: `ticket-note:${note.id}`,
            bypassPushCooldown: delivery.kind === 'INVITE' || delivery.kind === 'MENTION',
            channels: delivery.kind === 'INVITE' ? [DeliveryChannel.IN_APP, DeliveryChannel.EMAIL] : [DeliveryChannel.IN_APP],
        });
        // Null when the member turned these notices off; the delivery is still done.
        await this.source.manager.save(TicketNoteDelivery, { ...delivery, notificationId: notification?.id ?? null,
            state: 'SENT', attemptCount: delivery.attemptCount });
        this.emitNoteRefresh(delivery.recipientId, note);
    }

    private isAlreadyRead(delivery: TicketNoteDelivery, member?: TicketNoteMember): boolean {
        if (!member || typeof member.lastReadSequence !== 'number' || typeof delivery.sequence !== 'number') {
            return false;
        }
        if (delivery.kind === 'MESSAGE' || delivery.kind === 'MENTION') {
            return member.lastReadSequence >= delivery.sequence;
        }
        if (delivery.kind === 'SOLUTION') {
            return member.lastReadSequence > delivery.sequence;
        }
        // INVITE initializes lastReadSequence = note.eventSequence at join time, so never suppress invite by equality.
        return false;
    }

    private formatNoteMessage(delivery: TicketNoteDelivery, note: TicketNote, member?: TicketNoteMember): string {
        const unread = typeof note.eventSequence === 'number' && typeof member?.lastReadSequence === 'number'
            ? Math.max(1, note.eventSequence - member.lastReadSequence)
            : 1;
        if (delivery.kind === 'INVITE') {
            return 'Anda ditambahkan ke catatan internal.';
        }
        if (delivery.kind === 'MENTION') {
            return unread > 1
                ? `Anda disebut dalam catatan internal (${unread} pembaruan).`
                : 'Anda disebut dalam catatan internal.';
        }
        if (delivery.kind === 'SOLUTION') {
            return unread > 1
                ? `Solusi catatan internal diperbarui (${unread} pembaruan).`
                : 'Solusi catatan internal telah dipilih.';
        }
        return unread > 1
            ? `Ada ${unread} pembaruan catatan internal untuk Anda.`
            : 'Ada pembaruan catatan internal untuk Anda.';
    }

    private emitNoteRefresh(recipientId: string, note: TicketNote): void {
        this.gateway?.server?.to(`user:${recipientId}`)?.emit('ticket-note:changed', { ticketId: note.ticketId, noteId: note.id });
        this.gateway?.server?.to(`user:${recipientId}`)?.emit(`action-items:refresh:${recipientId}`, {});
    }
}

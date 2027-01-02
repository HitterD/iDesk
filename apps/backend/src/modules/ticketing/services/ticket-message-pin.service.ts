import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Not, Repository } from 'typeorm';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import { TicketMessage } from '../entities/ticket-message.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { EventsGateway } from '../presentation/gateways/events.gateway';
import { resolveTicketViewerAccess, TicketViewerAccess } from './ticket-oracle-access';
import { isDraftHiddenFrom } from '../utils/draft-visibility.util';
import { isTicketRequesterSide } from '../utils/oracle-ticket-access.util';
import { TICKET_CLOSED_MESSAGE } from '../utils/resolution-deadline.util';
import { presentMessage, summarizeReply } from '../utils/message-presenter.util';
import type { MessageEditor } from './ticket-message-edit.service';

/** At most this many messages are pinned per ticket; pinning one more releases the oldest. */
export const MAX_PINS = 3;

/** One entry of the pinned bar. Never carries who pinned it by id (only the name). */
export interface PinnedMessageSummary {
    id: string;
    senderName: string;
    snippet: string;
    pinnedAt: Date;
    isInternal: boolean;
    canUnpin?: boolean;
}

interface FetchedPins {
    summaries: PinnedMessageSummary[];
    owners: Map<string, string | null>;
}

/**
 * Pinning chat messages to the bar above a ticket's conversation. Any participant may pin a live
 * public message; the pinner, an admin or the assigned agent may release it. Each change leaves a
 * short system message (without the pinned text) and refreshes everyone's bar.
 */
@Injectable()
export class TicketMessagePinService {
    constructor(
        @InjectRepository(TicketMessage) private readonly messageRepo: Repository<TicketMessage>,
        @InjectRepository(Ticket) private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
        private readonly dataSource: DataSource,
        private readonly eventsGateway: EventsGateway,
    ) { }

    async pin(ticketId: string, messageId: string, viewer: MessageEditor): Promise<PinnedMessageSummary[]> {
        const { message, ticket, access } = await this.loadPinnable(ticketId, messageId, viewer);

        const announcement = await this.dataSource.transaction(async (manager) => {
            // One pin change per ticket at a time: two pins at once can no longer exceed MAX_PINS,
            // and a double click sees the first pin and writes nothing.
            await this.lockTicket(manager, ticketId);
            if (await this.isPinned(manager, message.id)) return null;
            const current = await this.pinnedIn(manager, ticketId);
            // Make room first: the oldest pins give way so at most MAX_PINS stay.
            for (const old of current.slice(0, Math.max(0, current.length - MAX_PINS + 1))) {
                await manager.update(TicketMessage, { id: old.id }, { pinnedAt: null, pinnedById: null });
            }
            await manager.update(TicketMessage, { id: message.id }, { pinnedAt: new Date(), pinnedById: viewer.id });
            return this.writeAnnouncement(manager, ticketId, viewer, 'menyematkan pesan');
        });
        if (announcement) this.eventsGateway.notifyNewMessage(ticketId, announcement);
        return this.forViewer(await this.broadcast(ticketId), access, viewer, ticket);
    }

    async unpin(ticketId: string, messageId: string, viewer: MessageEditor): Promise<PinnedMessageSummary[]> {
        const { message, ticket, access } = await this.loadPinnable(ticketId, messageId, viewer, { allowUnpinnable: true });
        if (!message.pinnedAt) return this.forViewer(await this.fetchPins(ticketId), access, viewer, ticket);
        const mayRelease = message.pinnedById === viewer.id || viewer.role === UserRole.ADMIN || ticket.assignedToId === viewer.id;
        if (!mayRelease) throw new ForbiddenException('Hanya yang menyematkan, admin, atau agent yang ditugaskan yang bisa melepasnya');

        const announcement = await this.dataSource.transaction(async (manager) => {
            await this.lockTicket(manager, ticketId);
            if (!(await this.isPinned(manager, message.id))) return null;
            await manager.update(TicketMessage, { id: message.id }, { pinnedAt: null, pinnedById: null });
            return this.writeAnnouncement(manager, ticketId, viewer, 'melepas sematan pesan');
        });
        if (announcement) this.eventsGateway.notifyNewMessage(ticketId, announcement);
        return this.forViewer(await this.broadcast(ticketId), access, viewer, ticket);
    }

    /** Releases the pin of a message that was just deleted (no system message: the delete speaks for itself). */
    async releaseDeleted(ticketId: string, messageId: string): Promise<void> {
        await this.messageRepo.update({ id: messageId, pinnedAt: Not(IsNull()) }, { pinnedAt: null, pinnedById: null });
        await this.broadcast(ticketId);
    }

    /** The ticket's pins, oldest first. Internal ones are included; the gateway filters them per room. */
    async listPins(ticketId: string): Promise<PinnedMessageSummary[]> {
        return (await this.fetchPins(ticketId)).summaries;
    }

    private async fetchPins(ticketId: string): Promise<FetchedPins> {
        const pinned = await this.messageRepo.find({
            where: { ticketId, pinnedAt: Not(IsNull()), deletedAt: IsNull() },
            relations: ['sender'],
            order: { pinnedAt: 'ASC' },
        });
        const owners = new Map<string, string | null>();
        const summaries = pinned.map((m) => {
            owners.set(m.id, m.pinnedById ?? null);
            const { senderName, snippet } = summarizeReply(m);
            return { id: m.id, senderName, snippet, pinnedAt: m.pinnedAt as Date, isInternal: Boolean(m.isInternal) };
        });
        return { summaries, owners };
    }

    private async broadcast(ticketId: string): Promise<FetchedPins> {
        const fetched = await this.fetchPins(ticketId);
        this.eventsGateway.notifyPinsChanged(ticketId, fetched.summaries);
        return fetched;
    }

    private pinnedIn(manager: EntityManager, ticketId: string): Promise<TicketMessage[]> {
        return manager.find(TicketMessage, {
            where: { ticketId, pinnedAt: Not(IsNull()), deletedAt: IsNull() },
            order: { pinnedAt: 'ASC' },
        });
    }

    /** "Budi menyematkan pesan": a short system line, never the pinned text. Sent after commit by the caller. */
    private async writeAnnouncement(manager: EntityManager, ticketId: string, viewer: MessageEditor, action: string) {
        const actor = await this.userRepo.findOne({ where: { id: viewer.id } });
        const name = actor?.fullName ?? 'Seseorang';
        const saved = await manager.save(TicketMessage, manager.create(TicketMessage, {
            ticketId, senderId: viewer.id, content: `${name} ${action}`, isSystemMessage: true, isInternal: false, source: 'WEB',
        }));
        return {
            ...presentMessage(saved),
            sender: { id: viewer.id, fullName: name, role: viewer.role, avatarUrl: actor?.avatarUrl ?? null },
        };
    }

    private async lockTicket(manager: EntityManager, ticketId: string): Promise<void> {
        const locked = await manager.findOne(Ticket, { where: { id: ticketId }, lock: { mode: 'pessimistic_write' } });
        if (locked && (locked.status === TicketStatus.CLOSED || locked.status === TicketStatus.CANCELLED)) {
            throw new BadRequestException(TICKET_CLOSED_MESSAGE);
        }
    }

    private async isPinned(manager: EntityManager, messageId: string): Promise<boolean> {
        const current = await manager.findOne(TicketMessage, { where: { id: messageId }, select: ['id', 'pinnedAt', 'deletedAt'] });
        return Boolean(current?.pinnedAt && !current?.deletedAt);
    }

    /** Requester-side callers never see pins of internal notes (the socket filters the same way). */
    private forViewer(
        fetched: FetchedPins,
        access: TicketViewerAccess,
        viewer: MessageEditor,
        ticket: Pick<Ticket, 'assignedToId'>,
    ): PinnedMessageSummary[] {
        const visible = access === 'handler' ? fetched.summaries : fetched.summaries.filter((p) => !p.isInternal);
        return visible.map((p) => ({
            ...p,
            canUnpin:
                viewer.role === UserRole.ADMIN ||
                ticket.assignedToId === viewer.id ||
                fetched.owners.get(p.id) === viewer.id,
        }));
    }

    private async loadPinnable(ticketId: string, messageId: string, viewer: MessageEditor, opts: { allowUnpinnable?: boolean } = {}) {
        const message = await this.messageRepo.findOne({ where: { id: messageId }, relations: ['sender'] });
        if (!message || message.ticketId !== ticketId) throw new NotFoundException('Pesan tidak ditemukan');
        const ticket = await this.ticketRepo.findOne({ where: { id: ticketId }, relations: ['participants'] });
        if (!ticket) throw new NotFoundException('Pesan tidak ditemukan');
        const access = await this.accessOf(ticket, viewer);
        if (!access) throw new ForbiddenException('Anda tidak bisa menyematkan pesan ini');
        if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
            throw new BadRequestException(TICKET_CLOSED_MESSAGE);
        }
        // Archived internal notes are read-only (Q19); a pin left on one before can still be released.
        const locked = message.isSystemMessage || message.deletedAt || message.isInternal;
        if (locked && !(opts.allowUnpinnable && message.pinnedAt)) {
            throw new BadRequestException('Pesan ini tidak bisa disematkan');
        }
        return { message, ticket, access };
    }

    private async accessOf(ticket: Ticket, viewer: MessageEditor): Promise<TicketViewerAccess | null> {
        // A USER must be on the ticket: the shared resolver checks it too, this keeps the intent explicit.
        if (viewer.role === UserRole.USER && !isTicketRequesterSide(viewer.id, ticket)) return null;
        if (await isDraftHiddenFrom(this.ticketRepo.manager, ticket, viewer)) return null;
        try {
            return resolveTicketViewerAccess(ticket, viewer);
        } catch {
            return null;
        }
    }
}

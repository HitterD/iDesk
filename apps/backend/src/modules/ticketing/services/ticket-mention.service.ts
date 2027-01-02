import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { Ticket } from '../entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { canAccessDraft } from '../../request-flow/domain/eform-delegation';
import { resolveTicketViewerAccess, TicketViewerAccess } from './ticket-oracle-access';
import { hasUnsubmittedDraft, isDraftHiddenFrom } from '../utils/draft-visibility.util';
import { isTicketRequesterSide } from '../utils/oracle-ticket-access.util';
import type { MessageEditor } from './ticket-message-edit.service';

export interface MentionCandidate {
    id: string;
    fullName: string;
    avatarUrl: string | null;
}

/**
 * Who may be @mentioned in a ticket's chat. The requester side may mention the people on the
 * ticket (requester, filer, participants, assigned agent); the handling team may also mention any
 * active staff who can handle this ticket. Nobody mentions themselves, and a mention never adds a
 * participant: it only notifies.
 */
@Injectable()
export class TicketMentionService {
    constructor(
        @InjectRepository(Ticket) private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User) private readonly userRepo: Repository<User>,
    ) { }

    async candidates(ticketId: string, viewer: MessageEditor, search = ''): Promise<MentionCandidate[]> {
        const ticket = await this.load(ticketId);
        const allowed = await this.allowedUsers(ticket, viewer);
        const q = search.trim().toLowerCase();
        return allowed
            .filter((u) => !q || u.fullName.toLowerCase().includes(q))
            .sort((a, b) => a.fullName.localeCompare(b.fullName))
            .map((u) => ({ id: u.id, fullName: u.fullName, avatarUrl: u.avatarUrl ?? null }));
    }

    /**
     * The subset of `ids` this viewer may mention on this ticket, without duplicates. In an internal
     * note only staff can be mentioned: the requester side cannot read it.
     */
    async filterAllowed(ticketId: string, viewer: MessageEditor, ids: string[], opts: { internal?: boolean } = {}): Promise<string[]> {
        const wanted = [...new Set(ids.filter((id) => typeof id === 'string' && id))];
        if (wanted.length === 0) return [];
        const ticket = await this.load(ticketId);
        const allowed = (await this.allowedUsers(ticket, viewer))
            .filter((u) => !opts.internal || (u.role !== UserRole.USER && this.canHandle(ticket, u)));
        const allowedIds = new Set(allowed.map((u) => u.id));
        return wanted.filter((id) => allowedIds.has(id));
    }

    private async allowedUsers(ticket: Ticket, viewer: MessageEditor): Promise<User[]> {
        const access = await this.accessOf(ticket, viewer);
        if (!access) throw new ForbiddenException('Anda tidak bisa menyebut orang di tiket ini');

        const involved = new Set<string>([
            ticket.userId, ticket.createdById, ticket.assignedToId,
            ...(ticket.participants ?? []).map((p) => p.userId),
        ].filter((id): id is string => Boolean(id)));

        const columns: (keyof User)[] = ['id', 'fullName', 'avatarUrl', 'role', 'siteId'];
        const onTicket = await this.userRepo.find({ where: { id: In([...involved]), isActive: true }, select: columns });
        // Staff who could handle it: never requesters, so they are left out of the scan.
        const staff = access === 'handler'
            ? await this.userRepo.find({ where: { isActive: true, role: Not(UserRole.USER) }, select: columns })
            : [];
        const users = [...new Map([...onTicket, ...staff].map((u) => [u.id, u])).values()];

        // On a draft nobody outside it may be pulled in, not even someone already on the ticket.
        const isDraft = await hasUnsubmittedDraft(this.ticketRepo.manager, ticket.id);
        const ownership = { requesterId: ticket.userId, createdById: ticket.createdById, siteId: ticket.siteId };
        return users.filter((u) => u.id !== viewer.id && (involved.has(u.id) || (access === 'handler' && this.canHandle(ticket, u)))
            && (!isDraft || canAccessDraft({ userId: u.id, role: u.role, siteId: u.siteId }, ownership)));
    }

    /** Staff who would see this ticket as its handling team (same team, scope and site rules). */
    private canHandle(ticket: Ticket, user: User): boolean {
        if (user.role === UserRole.USER) return false;
        try {
            return resolveTicketViewerAccess(ticket, user) === 'handler';
        } catch {
            return false;
        }
    }

    private async accessOf(ticket: Ticket, viewer: MessageEditor): Promise<TicketViewerAccess | null> {
        if (viewer.role === UserRole.USER && !isTicketRequesterSide(viewer.id, ticket)) return null;
        if (await isDraftHiddenFrom(this.ticketRepo.manager, ticket, viewer)) return null;
        try {
            return resolveTicketViewerAccess(ticket, viewer);
        } catch {
            return null;
        }
    }

    private async load(ticketId: string): Promise<Ticket> {
        const ticket = await this.ticketRepo.findOne({ where: { id: ticketId }, relations: ['participants'] });
        if (!ticket) throw new NotFoundException('Ticket not found');
        return ticket;
    }
}

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import { HandlingTeam, Ticket } from '../ticketing/entities/ticket.entity';
import {
    DEV_QUEUE_FILTERS,
    DEV_ROLES,
    DEV_TICKET_TYPES,
    type DevQueue,
} from '../ticketing/services/ticket-dev-queue.helper';

const DEFAULT_REQUESTER_LIMIT = 20;
const MAX_REQUESTER_LIMIT = 50;

export interface SearchRequestersOptions {
    q?: string;
    limit?: number;
    role?: UserRole;
    siteId?: string | null;
    crossSite: boolean;
    queue?: DevQueue;
    ids?: string[];
}

function buildDevTicketExists(
    qb: SelectQueryBuilder<User>,
    queue: DevQueue,
): string {
    const filter = DEV_QUEUE_FILTERS[queue];
    const sub = qb
        .subQuery()
        .select('1')
        .from(Ticket, 'ticket')
        .where('ticket.userId = "requester"."id"')
        .andWhere('ticket.deletedAt IS NULL')
        .andWhere(filter.team.sql, filter.team.params)
        .andWhere(filter.type.sql, filter.type.params);

    return `EXISTS ${sub.getQuery()}`;
}

/** The requester has raised at least one ticket that still exists. */
function buildAnyTicketExists(qb: SelectQueryBuilder<User>): string {
    const sub = qb
        .subQuery()
        .select('1')
        .from(Ticket, 'ticket')
        .where('ticket.userId = "requester"."id"')
        .andWhere('ticket.deletedAt IS NULL');

    return `EXISTS ${sub.getQuery()}`;
}

function buildItSiteTicketExists(
    qb: SelectQueryBuilder<User>,
    siteId: string,
): string {
    const sub = qb
        .subQuery()
        .select('1')
        .from(Ticket, 'ticket')
        .where('ticket.userId = "requester"."id"')
        .andWhere('ticket.deletedAt IS NULL')
        .andWhere('ticket.siteId = :ticketSiteId', { ticketSiteId: siteId })
        .andWhere('(ticket."handlingTeam" = :opsTeam OR ticket."handlingTeam" IS NULL)', {
            opsTeam: HandlingTeam.OPS_SUPPORT,
        })
        .andWhere('(ticket.ticketType NOT IN (:...devTypes) OR ticket.ticketType IS NULL)', {
            devTypes: DEV_TICKET_TYPES,
        });

    return `EXISTS ${sub.getQuery()}`;
}

/**
 * Server-side Pemohon lookup scoped to what the caller's role and queue may view.
 * Only people who have raised a ticket are listed: a Pemohon filter on someone with no tickets finds nothing.
 */
@Injectable()
export class RequesterLookupService {
    constructor(
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
    ) {}

    async searchRequesters(options: SearchRequestersOptions): Promise<User[]> {
        const limit = Math.min(
            Math.max(options.limit ?? DEFAULT_REQUESTER_LIMIT, 1),
            MAX_REQUESTER_LIMIT,
        );
        const isDevRole = Boolean(options.role && DEV_ROLES.includes(options.role));
        const hasDevQueueScope = Boolean(options.queue && (options.crossSite || isDevRole));
        if (!options.crossSite && !hasDevQueueScope && !options.siteId) {
            return [];
        }

        const qb = this.userRepo
            .createQueryBuilder('requester')
            .leftJoin('requester.department', 'department')
            .leftJoin('requester.site', 'site')
            .select([
                'requester.id',
                'requester.fullName',
                'requester.email',
                'requester.role',
                'requester.avatarUrl',
                'requester.siteId',
                'department.id',
                'department.name',
                'site.id',
                'site.code',
            ])
            .where('requester.isActive = :active', { active: true })
            .orderBy('requester.fullName', 'ASC')
            .take(limit);

        this.applyAccessScope(qb, options, isDevRole);

        if (options.ids?.length) {
            qb.andWhere('requester.id IN (:...ids)', {
                ids: options.ids.slice(0, MAX_REQUESTER_LIMIT),
            });
        }

        const term = options.q?.trim();
        if (term) {
            qb.andWhere(
                '(requester.fullName ILIKE :term OR requester.email ILIKE :term OR department.name ILIKE :term)',
                { term: `%${term}%` },
            );
        }

        return qb.getMany();
    }

    private applyAccessScope(
        qb: SelectQueryBuilder<User>,
        options: SearchRequestersOptions,
        isDevRole: boolean,
    ): void {
        if (options.crossSite) {
            if (options.siteId) {
                qb.andWhere('requester.siteId = :siteId', { siteId: options.siteId });
            }
            qb.andWhere(options.queue ? buildDevTicketExists(qb, options.queue) : buildAnyTicketExists(qb));
            return;
        }

        if (isDevRole && options.queue) {
            qb.andWhere(buildDevTicketExists(qb, options.queue));
            return;
        }

        if (options.siteId) {
            const delegatedItExists = buildItSiteTicketExists(qb, options.siteId);
            const anyTicketExists = buildAnyTicketExists(qb);
            qb.andWhere(`((requester.siteId = :siteId AND ${anyTicketExists}) OR ${delegatedItExists})`, {
                siteId: options.siteId,
            });
        }
    }
}

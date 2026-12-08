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
const DEV_HANDLING_TEAMS = [
    HandlingTeam.ORACLE_DEV,
    HandlingTeam.WEB_DEV,
    HandlingTeam.MOBILE_DEV,
] as const;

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
    queue?: DevQueue,
): string {
    const sub = qb
        .subQuery()
        .select('1')
        .from(Ticket, 'ticket')
        .where('ticket.userId = "requester"."id"')
        .andWhere('ticket.deletedAt IS NULL');

    if (queue) {
        const filter = DEV_QUEUE_FILTERS[queue];
        sub.andWhere(filter.team.sql, filter.team.params).andWhere(
            filter.type.sql,
            filter.type.params,
        );
    } else {
        sub.andWhere(
            '(ticket."handlingTeam" IN (:...devTeams) OR ticket.ticketType IN (:...devTypes))',
            { devTeams: DEV_HANDLING_TEAMS, devTypes: DEV_TICKET_TYPES },
        );
    }

    return `EXISTS ${sub.getQuery()}`;
}

/** Server-side Pemohon lookup scoped to what the caller's role and queue may view. */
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
        if (!options.crossSite && !isDevRole && !options.siteId) {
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
            if (options.queue) {
                qb.andWhere(buildDevTicketExists(qb, options.queue));
            }
            return;
        }

        if (isDevRole) {
            if (options.queue) {
                qb.andWhere(buildDevTicketExists(qb, options.queue));
                return;
            }
            const existsSql = buildDevTicketExists(qb);
            if (options.siteId) {
                qb.andWhere(`(requester.siteId = :siteId OR ${existsSql})`, {
                    siteId: options.siteId,
                });
            } else {
                qb.andWhere(existsSql);
            }
            return;
        }

        if (options.siteId) {
            qb.andWhere('requester.siteId = :siteId', { siteId: options.siteId });
        }
    }
}

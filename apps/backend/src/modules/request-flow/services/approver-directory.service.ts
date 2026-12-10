import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { assertSiteAccess, type SiteActor } from '../../../shared/core/utils/site-scope.util';
import { User } from '../../users/entities/user.entity';
import { RequestFlowReader } from './request-flow-reader';

export interface ApproverOption { id: string; fullName: string; jobTitle: string; department: string }

const RESULT_LIMIT = 30;
const MIN_QUERY = 0;
const LIKE_ESCAPE = /[\\%_]/g;

/**
 * Employees that may be named as a signer: active users of one site only (never another site, never the excluded
 * person). People of the preferred department come first; managers elsewhere in the site stay findable.
 */
@Injectable()
export class ApproverDirectoryService {
    constructor(
        @InjectRepository(User) private readonly users: Repository<User>,
        private readonly reader: RequestFlowReader,
    ) {}

    /** For the requester filling the form: their own site, minus themself. */
    async search(actorId: string, query?: string): Promise<ApproverOption[]> {
        const me = await this.users.findOne({ where: { id: actorId }, select: ['id', 'siteId', 'departmentId'] });
        // Without a site there is nothing to scope by: fail closed.
        if (!me?.siteId) return [];
        return this.list(me.siteId, actorId, me.departmentId, query);
    }

    /** For IT reviewing a ticket: the site of the ticket (checked against IT scope), minus the requester. */
    async searchForTicket(actor: SiteActor, ticketId: string, query?: string): Promise<ApproverOption[]> {
        const ctx = await this.reader.load(ticketId);
        assertSiteAccess(actor, ctx.ticket.siteId);
        if (!ctx.ticket.siteId) return [];
        const requester = await this.users.findOne({ where: { id: ctx.requesterId }, select: ['id', 'departmentId'] });
        return this.list(ctx.ticket.siteId, ctx.requesterId, requester?.departmentId ?? null, query);
    }

    private async list(siteId: string, excludeId: string, departmentId: string | null, query?: string): Promise<ApproverOption[]> {
        const qb = this.users.createQueryBuilder('u')
            .leftJoin('u.department', 'd')
            .select(['u.id', 'u.fullName', 'u.jobTitle', 'd.name'])
            .where('u."isActive" = true')
            .andWhere('u."siteId" = :siteId', { siteId })
            .andWhere('u.id != :actorId', { actorId: excludeId });
        const term = (query ?? '').trim();
        if (term.length > MIN_QUERY) {
            qb.andWhere(`(u."fullName" ILIKE :term ESCAPE '\\' OR u."jobTitle" ILIKE :term ESCAPE '\\')`, { term: `%${term.replace(LIKE_ESCAPE, '\\$&')}%` });
        }
        if (departmentId) {
            qb.addSelect(`CASE WHEN u."departmentId" = :departmentId THEN 0 ELSE 1 END`, 'dept_rank')
                .setParameter('departmentId', departmentId)
                .orderBy('dept_rank', 'ASC');
        }
        const rows = await qb.addOrderBy('u."fullName"', 'ASC').limit(RESULT_LIMIT).getMany();
        return rows.map((u) => ({ id: u.id, fullName: u.fullName, jobTitle: (u.jobTitle ?? '').trim(), department: u.department?.name ?? '' }));
    }
}

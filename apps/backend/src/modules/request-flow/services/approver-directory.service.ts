import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';

export interface ApproverOption { id: string; fullName: string; jobTitle: string; department: string }

const RESULT_LIMIT = 30;
const MIN_QUERY = 0;
const LIKE_ESCAPE = /[\%_]/g;

/**
 * Employees the requester may name as a signer: active users of the requester's own site only (never another site, never
 * the requester). People of the requester's department come first; managers elsewhere in the site stay findable.
 */
@Injectable()
export class ApproverDirectoryService {
    constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

    async search(actorId: string, query?: string): Promise<ApproverOption[]> {
        const me = await this.users.findOne({ where: { id: actorId }, select: ['id', 'siteId', 'departmentId'] });
        // Without a site there is nothing to scope by: fail closed.
        if (!me?.siteId) return [];
        const qb = this.users.createQueryBuilder('u')
            .leftJoin('u.department', 'd')
            .select(['u.id', 'u.fullName', 'u.jobTitle', 'd.name'])
            .where('u."isActive" = true')
            .andWhere('u."siteId" = :siteId', { siteId: me.siteId })
            .andWhere('u.id != :actorId', { actorId });
        const term = (query ?? '').trim();
        if (term.length > MIN_QUERY) {
            qb.andWhere(`(u."fullName" ILIKE :term ESCAPE '\' OR u."jobTitle" ILIKE :term ESCAPE '\')`, { term: `%${term.replace(LIKE_ESCAPE, '\$&')}%` });
        }
        if (me.departmentId) {
            qb.addSelect(`CASE WHEN u."departmentId" = :departmentId THEN 0 ELSE 1 END`, 'dept_rank')
                .setParameter('departmentId', me.departmentId)
                .orderBy('dept_rank', 'ASC');
        }
        const rows = await qb.addOrderBy('u."fullName"', 'ASC').limit(RESULT_LIMIT).getMany();
        return rows.map((u) => ({ id: u.id, fullName: u.fullName, jobTitle: (u.jobTitle ?? '').trim(), department: u.department?.name ?? '' }));
    }
}

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { assertSiteAccess, type SiteActor } from '../../../shared/core/utils/site-scope.util';
import { User } from '../../users/entities/user.entity';
import type { UserRole } from '../../users/enums/user-role.enum';
import { resolveTargetRequester } from '../domain/eform-delegation';
import { RequestFlowReader } from './request-flow-reader';

export interface ApproverOption {
    id: string;
    fullName: string;
    jobTitle: string;
    department: string;
    site: string;
}

export interface ApproverSearchResult {
    items: ApproverOption[];
    truncated: boolean;
}

interface SearchAlt {
    value: string;
    wholeWord: boolean;
}

const RESULT_LIMIT = 30;
const MAX_CLAUSES = 8;
const LIKE_ESCAPE = /[\\%_]/g;
const STRIP_PUNCT = /[.,;:()"']+/g;
const SEPARATORS = /[-/\s]+/g;

// Keep in sync with `normalizeForSearch` below; `concat_ws` skips NULL columns.
const NORMALIZED_HAYSTACK =
    `(' ' || regexp_replace(regexp_replace(lower(concat_ws(' ', u."fullName", u."jobTitle", d."name")), '[.,;:()"'']+', '', 'g'), '[-/\\s]+', ' ', 'g') || ' ')`;

const ALIAS_GROUPS: readonly (readonly SearchAlt[])[] = [
    [
        'kadep',
        'kepala departemen', 'departemen kepala', 'kepala dept', 'dept kepala',
        'department head', 'head department', 'head of department',
        'dept head', 'head dept', 'head of dept',
    ].map((value) => ({ value, wholeWord: false })),
    [
        'kadiv',
        'kepala divisi', 'divisi kepala', 'kepala div', 'div kepala',
        'division head', 'head division', 'head of division',
        'div head', 'head div', 'head of div',
    ].map((value) => ({ value, wholeWord: false })),
    [
        { value: 'gm', wholeWord: true },
        { value: 'general manager', wholeWord: false },
        { value: 'manager general', wholeWord: false },
    ],
    ['muhammad', 'muhamad', 'mohammad', 'mohamad', 'mochammad', 'mochamad'].map((value) => ({ value, wholeWord: false })),
];

const PHRASE_ENTRIES: ReadonlyArray<{ phrase: string; group: readonly SearchAlt[] }> = ALIAS_GROUPS
    .flatMap((group) => group.map((alt) => ({ phrase: alt.value, group })))
    .sort((a, b) => b.phrase.length - a.phrase.length);

function normalizeForSearch(raw: string): string {
    return raw.toLowerCase().replace(STRIP_PUNCT, '').replace(SEPARATORS, ' ').trim();
}

function escapeLike(value: string): string {
    return value.replace(LIKE_ESCAPE, '\\$&');
}

/** Splits a query into AND-ed clauses of OR-ed normalized alternatives (titles, spelling variants, plain tokens). */
function parseSearchClauses(rawQuery?: string): SearchAlt[][] {
    const normalized = normalizeForSearch(rawQuery ?? '');
    if (!normalized) return [];

    let remaining = ` ${normalized} `;
    const clauses: SearchAlt[][] = [];
    const matchedGroups = new Set<readonly SearchAlt[]>();

    for (const { phrase, group } of PHRASE_ENTRIES) {
        const needle = ` ${phrase} `;
        if (!remaining.includes(needle)) continue;
        while (remaining.includes(needle)) remaining = remaining.replace(needle, ' ');
        if (!matchedGroups.has(group)) {
            matchedGroups.add(group);
            clauses.push([...group]);
        }
    }

    for (const word of remaining.trim().split(' ')) {
        if (word) clauses.push([{ value: word, wholeWord: false }]);
    }

    return clauses.slice(0, MAX_CLAUSES);
}

/**
 * Employees that may be named as a signer: active users only, never the excluded person.
 * E-Form searches span every site (ranking the preferred site first, then preferred department within it)
 * so cross-site GM/Kadiv/Kadep remain findable and requesters without a site are not blocked.
 * Hardware review stays strictly scoped to the ticket site.
 */
@Injectable()
export class ApproverDirectoryService {
    constructor(
        @InjectRepository(User) private readonly users: Repository<User>,
        private readonly reader: RequestFlowReader,
    ) {}

    /** For the requester filling an E-Form (or Admin/OPS Support filing for someone else): all sites, target site first. */
    async searchForRequester(
        actor: { userId: string; role: UserRole },
        query?: string,
        requestedRequesterId?: string,
    ): Promise<ApproverSearchResult> {
        const target = await resolveTargetRequester(actor, requestedRequesterId, this.users);
        if (target.isDelegated) {
            return this.list({
                siteId: target.requester.siteId ?? null,
                excludeId: target.requester.id,
                departmentId: target.requester.departmentId ?? null,
                query,
                allowAllSites: true,
            });
        }
        return this.search(actor.userId, query);
    }

    /** For the requester filling an E-Form: all sites (own site first), minus themself. */
    async search(actorId: string, query?: string): Promise<ApproverSearchResult> {
        const me = await this.users.findOne({ where: { id: actorId }, select: ['id', 'siteId', 'departmentId'] });
        return this.list({
            siteId: me?.siteId ?? null,
            excludeId: actorId,
            departmentId: me?.departmentId ?? null,
            query,
            allowAllSites: true,
        });
    }

    /** For IT reviewing a ticket: E-Form spans all sites (ticket site first); Hardware stays ticket-site only. */
    async searchForTicket(actor: SiteActor, ticketId: string, query?: string): Promise<ApproverSearchResult> {
        const ctx = await this.reader.load(ticketId);
        assertSiteAccess(actor, ctx.ticket.siteId);
        const allowAllSites = ctx.kind === 'EFORM';
        if (!allowAllSites && !ctx.ticket.siteId) return { items: [], truncated: false };
        const requester = await this.users.findOne({ where: { id: ctx.requesterId }, select: ['id', 'departmentId'] });
        return this.list({
            siteId: ctx.ticket.siteId ?? null,
            excludeId: ctx.requesterId,
            departmentId: requester?.departmentId ?? null,
            query,
            allowAllSites,
        });
    }

    private async list(options: {
        siteId: string | null;
        excludeId: string;
        departmentId: string | null;
        query?: string;
        allowAllSites: boolean;
    }): Promise<ApproverSearchResult> {
        const qb = this.users.createQueryBuilder('u')
            .leftJoin('u.department', 'd')
            .leftJoin('u.site', 's')
            .select(['u.id', 'u.fullName', 'u.jobTitle', 'd.name', 's.code', 's.name'])
            .where('u."isActive" = true')
            .andWhere('u.id != :actorId', { actorId: options.excludeId });

        if (!options.allowAllSites && options.siteId) {
            qb.andWhere('u."siteId" = :siteId', { siteId: options.siteId });
        }

        const clauses = parseSearchClauses(options.query);
        clauses.forEach((alternatives, ci) => {
            const params: Record<string, string> = {};
            const parts = alternatives.map((alt, ai) => {
                const key = `t${ci}_${ai}`;
                const escaped = escapeLike(alt.value);
                params[key] = alt.wholeWord ? `% ${escaped} %` : `%${escaped}%`;
                return `${NORMALIZED_HAYSTACK} ILIKE :${key} ESCAPE '\\'`;
            });
            qb.andWhere(parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`, params);
        });

        this.applyRanking(qb, options.siteId, options.departmentId, options.allowAllSites);

        const rows = await qb.limit(RESULT_LIMIT + 1).getMany();
        const truncated = rows.length > RESULT_LIMIT;
        const items = (truncated ? rows.slice(0, RESULT_LIMIT) : rows).map((u) => ({
            id: u.id,
            fullName: u.fullName,
            jobTitle: (u.jobTitle ?? '').trim(),
            department: u.department?.name ?? '',
            site: (u.site?.code ?? u.site?.name ?? '').trim(),
        }));
        return { items, truncated };
    }

    private applyRanking(
        qb: ReturnType<Repository<User>['createQueryBuilder']>,
        siteId: string | null,
        departmentId: string | null,
        allowAllSites: boolean,
    ): void {
        let hasOrder = false;
        if (allowAllSites && siteId) {
            qb.addSelect(`CASE WHEN u."siteId" = :siteId THEN 0 ELSE 1 END`, 'site_rank')
                .setParameter('siteId', siteId)
                .orderBy('site_rank', 'ASC');
            hasOrder = true;
        }
        if (departmentId) {
            const deptExpr = allowAllSites && siteId
                ? `CASE WHEN u."siteId" = :siteId AND u."departmentId" = :departmentId THEN 0 ELSE 1 END`
                : `CASE WHEN u."departmentId" = :departmentId THEN 0 ELSE 1 END`;
            qb.addSelect(deptExpr, 'dept_rank').setParameter('departmentId', departmentId);
            if (hasOrder) qb.addOrderBy('dept_rank', 'ASC');
            else qb.orderBy('dept_rank', 'ASC');
            hasOrder = true;
        }
        if (hasOrder) qb.addOrderBy('u."fullName"', 'ASC');
        else qb.orderBy('u."fullName"', 'ASC');
    }
}

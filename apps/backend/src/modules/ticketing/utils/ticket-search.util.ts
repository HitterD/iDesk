import { Brackets, ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/** More words than this are ignored: a pasted paragraph must not build a huge query. */
export const MAX_SEARCH_TOKENS = 8;

/**
 * Words of a ticket search, lowercased. A leading `#` is dropped because the UI shows ticket
 * numbers as `#091126-IND-0004` while they are stored without it.
 */
export function ticketSearchTokens(raw?: string | null): string[] {
    if (!raw) return [];
    return raw
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .map((word) => word.replace(/^#+/, ''))
        .filter(Boolean)
        .slice(0, MAX_SEARCH_TOKENS);
}

/** `%word%` for ILIKE, with the LIKE wildcards in the word itself taken literally. */
export function containsPattern(word: string): string {
    return `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * Requester fields that a search word may match: name, NIK, email and department.
 * Written as `= ANY(ARRAY(subquery))` rather than a correlated EXISTS: the subquery runs once,
 * so Postgres can combine it with the trigram indexes on the ticket columns (a bitmap OR)
 * instead of reading every ticket to count the results.
 */
const requesterMatch = (alias: string, param: string) =>
    `${alias}."userId" = ANY(ARRAY(SELECT ts_req.id FROM users ts_req LEFT JOIN departments ts_dept ON ts_dept.id = ts_req."departmentId"
        WHERE ts_req."fullName" ILIKE :${param} OR ts_req."employeeId" ILIKE :${param}
        OR ts_req.email ILIKE :${param} OR ts_dept.name ILIKE :${param}))`;

/** The PIC's name (same shape as above). */
const assigneeMatch = (alias: string, param: string) =>
    `${alias}."assignedToId" = ANY(ARRAY(SELECT ts_pic.id FROM users ts_pic WHERE ts_pic."fullName" ILIKE :${param}))`;

/**
 * One search rule for every ticket list and the header search: each word (any order) must appear,
 * as part of a word too ("kompu" finds "komputer"), in the title, description, ticket number,
 * requester (name, NIK, email, department) or PIC name. Only needs the ticket alias, so it works
 * whatever the query builder has joined.
 */
export function applyTicketSearch<T extends ObjectLiteral>(qb: SelectQueryBuilder<T>, search?: string | null, alias = 'ticket'): void {
    const tokens = ticketSearchTokens(search);
    tokens.forEach((token, index) => {
        const param = `ticketSearch${index}`;
        qb.andWhere(new Brackets((word) => {
            word.where(`${alias}.title ILIKE :${param}`)
                .orWhere(`${alias}.description ILIKE :${param}`)
                .orWhere(`${alias}."ticketNumber" ILIKE :${param}`)
                .orWhere(requesterMatch(alias, param))
                .orWhere(assigneeMatch(alias, param));
        }), { [param]: containsPattern(token) });
    });
}

/**
 * Rank of a ticket for the header search (lower is better): the exact number first, then a
 * number that contains every word, then a title that does, then any other match.
 */
export function ticketSearchRank(ticket: { ticketNumber?: string | null; title?: string | null }, search: string): number {
    const tokens = ticketSearchTokens(search);
    if (!tokens.length) return 3;
    const ticketNumber = (ticket.ticketNumber ?? '').toLowerCase();
    const title = (ticket.title ?? '').toLowerCase();
    if (tokens.length === 1 && ticketNumber === tokens[0]) return 0;
    if (tokens.every((token) => ticketNumber.includes(token))) return 1;
    if (tokens.every((token) => title.includes(token))) return 2;
    return 3;
}

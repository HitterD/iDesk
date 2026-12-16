/**
 * The ticket search rule, the same as the server's (`ticket-search.util.ts`): every word, in any
 * order, must appear (also as part of a word) in the title, description, ticket number, requester
 * name, NIK, email or department, or the PIC's name. Used where a view filters tickets it already
 * loaded (Kanban), so it finds exactly what the Tabel view finds.
 */
export const MAX_SEARCH_TOKENS = 8;

/** Lowercase words; the `#` shown before ticket numbers is dropped (numbers are stored without it). */
export function ticketSearchTokens(raw?: string | null): string[] {
    if (!raw) return [];
    return raw.trim().toLowerCase().split(/\s+/)
        .map((word) => word.replace(/^#+/, ''))
        .filter(Boolean)
        .slice(0, MAX_SEARCH_TOKENS);
}

interface SearchablePerson {
    fullName?: string | null;
    employeeId?: string | null;
    email?: string | null;
    department?: { name?: string | null } | string | null;
}

export interface SearchableTicket {
    title?: string | null;
    description?: string | null;
    ticketNumber?: string | null;
    user?: SearchablePerson | null;
    assignedTo?: { fullName?: string | null } | null;
}

const departmentName = (person?: SearchablePerson | null) =>
    typeof person?.department === 'string' ? person.department : person?.department?.name;

function searchableFields(ticket: SearchableTicket): string[] {
    const requester = ticket.user;
    return [
        ticket.title, ticket.description, ticket.ticketNumber,
        requester?.fullName, requester?.employeeId, requester?.email, departmentName(requester),
        ticket.assignedTo?.fullName,
    ].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());
}

export function matchesTicketSearch(ticket: SearchableTicket, raw?: string | null): boolean {
    const tokens = ticketSearchTokens(raw);
    if (!tokens.length) return true;
    const fields = searchableFields(ticket);
    return tokens.every((token) => fields.some((field) => field.includes(token)));
}

/** True when the text is exactly one ticket number as shown or stored (`#091126-IND-0004`). */
export function isExactTicketNumber(raw: string, ticketNumber?: string | null): boolean {
    const tokens = ticketSearchTokens(raw);
    return tokens.length === 1 && Boolean(ticketNumber) && tokens[0] === ticketNumber!.toLowerCase();
}

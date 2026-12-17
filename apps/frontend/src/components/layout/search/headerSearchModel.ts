import { isExactTicketNumber } from '@/lib/ticketSearch';
import { frequentMenus, readRecentTickets } from './searchHistory';
import { matchMenu, type MenuEntry } from './searchMenuStore';

/** What the server's unified search returns for the header (see SearchService). */
export interface HeaderSearchResponse {
    tickets: Array<{ id: string; ticketNumber: string; title: string; status: string; priority: string; userName?: string }>;
    users: Array<{ id: string; fullName: string; email: string; employeeId?: string; department?: string }>;
    articles: Array<{ id: string; title: string; category?: string }>;
}

export type HeaderOption =
    | { kind: 'ticket'; id: string; ticketNumber?: string | null; title: string; status?: string; userName?: string }
    | { kind: 'menu'; entry: MenuEntry }
    | { kind: 'article'; id: string; title: string; category?: string }
    | { kind: 'person'; id: string; fullName: string; employeeId?: string; department?: string; email?: string }
    | { kind: 'all'; query: string };

export interface HeaderGroup {
    id: 'recent' | 'tickets' | 'menu' | 'articles' | 'people' | 'all';
    label: string;
    options: HeaderOption[];
}

/** Shown per group (Q10): tickets 6, menu 4, articles 3, people 3. */
export const GROUP_LIMITS = { tickets: 6, menu: 4, articles: 3, people: 3, recent: 5 } as const;
/** Fewer letters than this show the "before typing" list instead of results. */
export const MIN_QUERY_LENGTH = 2;

/** Before typing (Q9): tickets opened lately and the pages used most. */
export function idleGroups(userId: string | undefined, menu: MenuEntry[]): HeaderGroup[] {
    const recent = readRecentTickets(userId).slice(0, GROUP_LIMITS.recent)
        .map((t): HeaderOption => ({ kind: 'ticket', id: t.id, ticketNumber: t.ticketNumber, title: t.title, status: t.status }));
    const menus = frequentMenus(userId, menu, GROUP_LIMITS.menu).map((entry): HeaderOption => ({ kind: 'menu', entry }));
    return [
        { id: 'recent' as const, label: 'Terakhir dibuka', options: recent },
        { id: 'menu' as const, label: 'Menu', options: menus },
    ].filter((group) => group.options.length > 0);
}

/** Results for a typed query, in the order the dropdown shows them, ending with "see all tickets". */
export function resultGroups(query: string, data: HeaderSearchResponse | undefined, menu: MenuEntry[]): HeaderGroup[] {
    const tickets = (data?.tickets ?? []).slice(0, GROUP_LIMITS.tickets)
        .map((t): HeaderOption => ({ kind: 'ticket', id: t.id, ticketNumber: t.ticketNumber, title: t.title, status: t.status, userName: t.userName }));
    const menus = matchMenu(menu, query, GROUP_LIMITS.menu).map((entry): HeaderOption => ({ kind: 'menu', entry }));
    const articles = (data?.articles ?? []).slice(0, GROUP_LIMITS.articles)
        .map((a): HeaderOption => ({ kind: 'article', id: a.id, title: a.title, category: a.category }));
    const people = (data?.users ?? []).slice(0, GROUP_LIMITS.people)
        .map((u): HeaderOption => ({ kind: 'person', id: u.id, fullName: u.fullName, employeeId: u.employeeId, department: u.department, email: u.email }));
    return [
        { id: 'tickets' as const, label: 'Tiket', options: tickets },
        { id: 'menu' as const, label: 'Menu', options: menus },
        { id: 'articles' as const, label: 'Knowledge Base', options: articles },
        { id: 'people' as const, label: 'Orang', options: people },
        // "See all" only when there is something to see.
        { id: 'all' as const, label: '', options: (tickets.length ? [{ kind: 'all', query: query.trim() }] : []) as HeaderOption[] },
    ].filter((group) => group.options.length > 0);
}

export const flattenOptions = (groups: HeaderGroup[]): HeaderOption[] => groups.flatMap((group) => group.options);

/** Enter with nothing picked (Q7): the ticket whose number was typed exactly, else "see all". */
export function enterTarget(query: string, options: HeaderOption[]): HeaderOption | null {
    const exact = options.find((option) => option.kind === 'ticket' && isExactTicketNumber(query, option.ticketNumber));
    return exact ?? options.find((option) => option.kind === 'all') ?? null;
}

/** Ticket queue pages, in the order the header prefers for "see all" (Q11). */
const TICKET_LIST_KEYS = ['tickets', 'oracle_k2_tickets', 'web_dev_tickets', 'mobile_dev_tickets'];

/** The main ticket list this user can open (manager, IT Support or a dev queue). */
export function ticketListPath(menu: MenuEntry[]): string {
    for (const key of TICKET_LIST_KEYS) {
        const entry = menu.find((item) => item.key === key);
        if (entry) return entry.path;
    }
    return '/tickets/list';
}

/** Where an option leads; list links carry only the search, so no older filter hides results. */
export function optionHref(option: HeaderOption, listPath: string): string {
    switch (option.kind) {
        case 'ticket': return `/tickets/${option.id}`;
        case 'menu': return option.entry.path;
        case 'article': return `/kb/articles/${option.id}`;
        case 'person': return `${listPath}?req=${encodeURIComponent(option.id)}`;
        case 'all': return `${listPath}?q=${encodeURIComponent(option.query)}`;
    }
}

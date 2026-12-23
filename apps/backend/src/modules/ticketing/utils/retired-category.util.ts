/** Category a ticket gets when none (or a retired one) is given. */
export const DEFAULT_TICKET_CATEGORY = 'GENERAL';

/**
 * Categories no longer offered on new tickets (owner decision 2026-12-23), lower case.
 * Their `ticket_attributes` rows stay: old tickets, reports and filters keep the old text.
 */
const RETIRED_CATEGORIES: ReadonlySet<string> = new Set(['general inquiry', 'billing']);

export const isRetiredCategory = (category: string): boolean =>
    RETIRED_CATEGORIES.has(category.trim().toLowerCase());

/**
 * The category to store on a new ticket. A saved draft, a personal template or iPop's resend
 * queue may still hold a retired category; that ticket is filed as General, not refused.
 */
export const newTicketCategory = (category?: string | null): string =>
    !category || isRetiredCategory(category) ? DEFAULT_TICKET_CATEGORY : category;

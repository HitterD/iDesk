import { UserRole } from '../../users/enums/user-role.enum';

/**
 * Who may see other people's Zoom bookings, and who may book on top of one.
 *
 * Requesters (role USER) only need to know when an account is busy: the server picks
 * the account for them. They get their own bookings in full and, for anyone else's,
 * only the account and the time. ICT staff and managers keep the full calendar.
 * The list is an allow-list, so a new role sees busy times only until it is added.
 */
const FULL_CALENDAR_ROLES: ReadonlySet<string> = new Set<string>([
    UserRole.ADMIN,
    UserRole.AGENT,
    UserRole.AGENT_OPERATIONAL_SUPPORT,
    UserRole.AGENT_ORACLE,
    UserRole.AGENT_WEB_DEV,
    UserRole.AGENT_MOBILE_DEV,
    UserRole.AGENT_ADMIN,
    UserRole.MANAGER,
]);

/** Text a requester sees in place of someone else's meeting title. */
export const OTHER_BOOKING_TITLE = 'Terisi';
/** Text a requester sees in place of someone else's name. */
export const OTHER_BOOKER_LABEL = 'Pengguna lain';

export function seesOthersBookings(role?: string): boolean {
    return Boolean(role && FULL_CALENDAR_ROLES.has(role));
}

/** Emergency double booking (two meetings on one account) is for ICT staff and managers only. */
export function mayDoubleBook(role?: string): boolean {
    return seesOthersBookings(role);
}

/**
 * Stand-in ids for other people's bookings within one response. The same booking keeps
 * the same stand-in across slots (the client de-duplicates by id), but the real id,
 * which opens the booking's details, is not sent.
 */
export function createBookingIdMasker(): (realId: string) => string {
    const ids = new Map<string, string>();
    return (realId: string) => {
        let masked = ids.get(realId);
        if (!masked) {
            masked = `busy-${ids.size + 1}`;
            ids.set(realId, masked);
        }
        return masked;
    };
}

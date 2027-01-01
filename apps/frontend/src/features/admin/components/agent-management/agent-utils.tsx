import React from 'react';
import { differenceInCalendarDays } from 'date-fns';
import { Ticket } from '@/types/ticket.types';
import { Site } from '@/types/admin.types';

// Extended Ticket interface with site field (backend returns this)
export interface TicketWithSite extends Ticket {
    site?: Site;
}

// Role and site presentation live in agent-types; re-exported here so the many
// existing `from './agent-utils'` imports keep resolving to the same objects.
export {
    SITE_COLORS,
    ROLE_CONFIG,
    ROLE_ORDER,
    getRoleConfig,
    getRoleLabel,
    getAvatarColor,
} from './agent-types';
export type { UserRoleKey, RoleConfigEntry } from './agent-types';

/** Name and NIK together: names repeat among thousands of accounts. */
export const personLine = (user: { fullName: string; employeeId?: string | null }): string =>
    `${user.fullName} · ${user.employeeId ? `NIK ${user.employeeId}` : 'Tanpa NIK'}`;

// M3: Helper function to highlight search matches
export const highlightText = (text: string, query: string): React.ReactNode => {
    if (!query || !text) return text;
    const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
    return parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase() ? (
            <mark key={i} className="bg-yellow-200 dark:bg-yellow-600/40 rounded px-0.5">{part}</mark>
        ) : part
    );
};

// Color palette per-preset index — cycles through 6 distinct colors
export const PRESET_COLORS = [
    { dot: 'bg-[#2d4a8c]', text: 'text-[#2d4a8c] dark:text-[#a9bdf0]', ring: 'ring-[#2d4a8c]/25 dark:ring-[#a9bdf0]/30', bg: 'bg-[#2d4a8c]/8 dark:bg-[#2d4a8c]/25', hover: 'hover:bg-[#2d4a8c]/8 dark:hover:bg-[#2d4a8c]/20' },
    { dot: 'bg-sky-500', text: 'text-sky-700 dark:text-sky-300', ring: 'ring-sky-200 dark:ring-sky-800', bg: 'bg-sky-50 dark:bg-sky-900/30', hover: 'hover:bg-sky-50 dark:hover:bg-sky-900/20' },
    { dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', ring: 'ring-emerald-200 dark:ring-emerald-800', bg: 'bg-emerald-50 dark:bg-emerald-900/30', hover: 'hover:bg-emerald-50 dark:hover:bg-emerald-900/20' },
    { dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300', ring: 'ring-amber-200 dark:ring-amber-800', bg: 'bg-amber-50 dark:bg-amber-900/30', hover: 'hover:bg-amber-50 dark:hover:bg-amber-900/20' },
    { dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300', ring: 'ring-rose-200 dark:ring-rose-800', bg: 'bg-rose-50 dark:bg-rose-900/30', hover: 'hover:bg-rose-50 dark:hover:bg-rose-900/20' },
    { dot: 'bg-teal-500', text: 'text-teal-700 dark:text-teal-300', ring: 'ring-teal-200 dark:ring-teal-800', bg: 'bg-teal-50 dark:bg-teal-900/30', hover: 'hover:bg-teal-50 dark:hover:bg-teal-900/20' },
];

export const STALE_LOGIN_DAYS = 90;

/**
 * When the account last signed in, by calendar day.
 *
 * Deliberately says nothing about *online*: `lastActiveAt` is only stamped at login, so a recent value
 * proves the session started recently, not that the user is connected. Live status comes from `usePresence`.
 */
export const describeLastLogin = (date: string | null | undefined): { text: string; isStale: boolean; isNever: boolean } => {
    if (!date) return { text: 'Belum pernah', isStale: false, isNever: true };
    const days = Math.max(0, differenceInCalendarDays(new Date(), new Date(date)));
    const text = days === 0 ? 'Hari ini' : days === 1 ? 'Kemarin' : `${days} hari lalu`;
    return { text, isStale: days >= STALE_LOGIN_DAYS, isNever: false };
};

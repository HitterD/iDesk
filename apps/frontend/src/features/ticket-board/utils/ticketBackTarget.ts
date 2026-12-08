/** Where "back to the list" leads from a ticket detail page, and the label shown on the back button. */
export interface TicketBackTarget {
    path: string;
    label: string;
}

/** Navigation state that asks the shell to restore the list's scroll position on arrival. */
export const RESTORE_LIST_SCROLL_STATE = { restoreScroll: true } as const;

interface BackTargetInput {
    state: unknown;
    search: string;
    handlingTeam?: string | null;
}

const LABEL_BY_PATH: ReadonlyArray<readonly [(path: string) => boolean, string]> = [
    [p => p === '/kanban', 'Kembali ke Kanban'],
    [p => p === '/tickets/oracle-k2', 'Kembali ke Oracle K2'],
    [p => p === '/tickets/web-developer', 'Kembali ke Web Developer'],
    [p => p === '/tickets/mobile-developer', 'Kembali ke Mobile Developer'],
    [p => p.startsWith('/manager/tickets'), 'Kembali ke Tiket Manager'],
    [p => p.startsWith('/hardware-requests'), 'Kembali ke Hardware Request'],
    [p => p === '/client/my-tickets', 'Kembali ke Tiket Saya'],
    [p => p.startsWith('/tickets/queue/'), 'Kembali ke Antrian'],
    [p => p === '/dashboard' || p === '/manager/dashboard', 'Kembali ke Dashboard'],
];

const FROM_PARAM: Record<string, TicketBackTarget> = {
    'my-tickets': { path: '/client/my-tickets', label: 'Kembali ke Tiket Saya' },
    kanban: { path: '/kanban', label: 'Kembali ke Kanban' },
    oracle: { path: '/tickets/oracle-k2', label: 'Kembali ke Oracle K2' },
    'web-dev': { path: '/tickets/web-developer', label: 'Kembali ke Web Developer' },
    'web-developer': { path: '/tickets/web-developer', label: 'Kembali ke Web Developer' },
    'mobile-dev': { path: '/tickets/mobile-developer', label: 'Kembali ke Mobile Developer' },
    'mobile-developer': { path: '/tickets/mobile-developer', label: 'Kembali ke Mobile Developer' },
};

const TEAM_FALLBACK: Record<string, TicketBackTarget> = {
    ORACLE_DEV: FROM_PARAM.oracle,
    WEB_DEV: FROM_PARAM['web-dev'],
    MOBILE_DEV: FROM_PARAM['mobile-dev'],
};

/** Same-origin absolute path only: `//host` and `/\host` are protocol-relative and would leave the app. */
const isLocalPath = (value: unknown): value is string =>
    typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\');

const DEFAULT_TARGET: TicketBackTarget = { path: '/tickets/list', label: 'Kembali ke Daftar Tiket' };

/**
 * Single source of truth for "back" from a ticket: `location.state.from` first, then `?from=`,
 * then the handling team's queue, then the ticket list. Used by the header button and the Esc key.
 */
export function resolveTicketBackTarget({ state, search, handlingTeam }: BackTargetInput): TicketBackTarget {
    const stateFrom = (state as { from?: unknown } | null)?.from;
    if (isLocalPath(stateFrom)) {
        const rawPath = stateFrom.split('?')[0];
        const match = LABEL_BY_PATH.find(([test]) => test(rawPath));
        return { path: stateFrom, label: match ? match[1] : DEFAULT_TARGET.label };
    }
    const from = new URLSearchParams(search).get('from');
    if (from && FROM_PARAM[from]) return FROM_PARAM[from];
    if (handlingTeam && TEAM_FALLBACK[handlingTeam]) return TEAM_FALLBACK[handlingTeam];
    return DEFAULT_TARGET;
}

export interface Site {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    tvToken: string | null;
    ringtoneNewTicket: string | null;
    ringtoneNewTicketSupport?: string | null;
    ringtoneNewTicketOracle?: string | null;
    ringtoneNewTicketWebDev?: string | null;
    ringtoneNewTicketMobileDev?: string | null;
    ringtoneInProgress: string | null;
    ringtoneClosing: string | null;
    closingTime: string | null;
    tvShowsDevTickets?: boolean;
    tvTheme?: 'light' | 'dark';
}

export type RingtoneSlot = 'newTicket' | 'newTicketSupport' | 'newTicketOracle' | 'newTicketWebDev' | 'newTicketMobileDev' | 'inProgress' | 'closing';

export interface SlotConfig { slot: RingtoneSlot; field: keyof Site; label: string; defaultUrl: string; defaultLabel: string }

export const RINGTONE_SLOTS: SlotConfig[] = [
    { slot: 'newTicketSupport', field: 'ringtoneNewTicketSupport', label: 'Tiket IT Support', defaultUrl: '/sounds/divisions/new-ticket-it-support.mp3', defaultLabel: 'Bawaan: Chime + "New Ticket IT Support"' },
    { slot: 'newTicketOracle', field: 'ringtoneNewTicketOracle', label: 'Tiket Oracle / K2', defaultUrl: '/sounds/divisions/new-ticket-oracle.mp3', defaultLabel: 'Bawaan: Chime + "New Ticket Oracle K2"' },
    { slot: 'newTicketWebDev', field: 'ringtoneNewTicketWebDev', label: 'Tiket Web Dev', defaultUrl: '/sounds/divisions/new-ticket-web-dev.mp3', defaultLabel: 'Bawaan: Chime + "New Ticket Web Developer"' },
    { slot: 'newTicketMobileDev', field: 'ringtoneNewTicketMobileDev', label: 'Tiket Mobile Dev', defaultUrl: '/sounds/divisions/new-ticket-mobile-dev.mp3', defaultLabel: 'Bawaan: Chime + "New Ticket Mobile Developer"' },
    { slot: 'inProgress', field: 'ringtoneInProgress', label: 'Mulai dikerjakan', defaultUrl: '/sounds/default/assigned.mp3', defaultLabel: 'Bawaan: Chime Assigned' },
    { slot: 'closing', field: 'ringtoneClosing', label: 'Jam pulang', defaultUrl: '/sounds/default/new-ticket.mp3', defaultLabel: 'Bawaan: Chime Pulang' },
];

const DIVISION_SLOTS = new Set<RingtoneSlot>(['newTicketSupport', 'newTicketOracle', 'newTicketWebDev', 'newTicketMobileDev']);

/** What a slot plays now. An empty division slot still plays the older site-wide "new ticket" upload. */
export function slotState(site: Site, cfg: SlotConfig) {
    const own = site[cfg.field] as string | null | undefined;
    const inherits = !own && DIVISION_SLOTS.has(cfg.slot) && !!site.ringtoneNewTicket;
    const url = own || (inherits ? site.ringtoneNewTicket : null);
    return { url, inherits, clearSlot: (inherits ? 'newTicket' : cfg.slot) as RingtoneSlot, playUrl: url || cfg.defaultUrl };
}

export const boardUrl = (token: string) => `${window.location.origin}/tv/${token}`;
export const fileName = (url: string) => decodeURIComponent(url.split('/').pop() || url);

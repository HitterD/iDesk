import type { AccessGroup, AccessItem } from '../../api';

export const KIND_LABEL: Record<string, string> = { VPN: 'VPN', WEBSITE: 'Website', NETWORK: 'Network', FLASHDISK: 'Flashdisk', EMAIL: 'Email', SYNOLOGY_NAS: 'Synology NAS' };
export const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;

/** What each group means, said when it is empty, and in the order the KPI cards stand. */
export const GROUP_ORDER: readonly AccessGroup[] = ['soon', 'expired', 'active', 'permanent'];
export const GROUP_EMPTY: Record<AccessGroup, string> = {
    soon: 'Tidak ada akses yang berakhir dalam 7 hari ke depan.',
    expired: 'Tidak ada akses yang sudah lewat masa berlakunya.',
    active: 'Tidak ada akses aktif dengan tanggal berakhir.',
    permanent: 'Tidak ada akses permanen.',
};
export const GROUP_NAME: Record<AccessGroup, string> = { soon: 'segera berakhir', expired: 'kedaluwarsa', active: 'aktif', permanent: 'permanen' };

/** Access ending within this many days is shown in red, not amber. */
const URGENT_DAYS = 3;
export const isUrgent = (item: AccessItem): boolean => item.daysLeft !== null && item.daysLeft >= 0 && item.daysLeft <= URGENT_DAYS;

const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const monthName = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'short' });
export const showDay = (value: string): string => {
    const at = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(at.getTime()) ? value : day.format(at);
};

export function accessStatus(item: AccessItem): string {
    if (item.daysLeft === null) return 'Permanen';
    if (item.daysLeft < 0) return `Lewat ${Math.abs(item.daysLeft)} hari`;
    return item.daysLeft === 0 ? 'Berakhir hari ini' : `Sisa ${item.daysLeft} hari`;
}

/** The timeline shows 3 months back and 6 months ahead of today, like the mockup. */
const MONTHS_BACK = 3;
export const MONTHS_SHOWN = 9;

export interface Timeline { pos: (iso: string | null, fallback: number) => number; months: string[]; today: number }

/** The window of the timeline: first day of the month MONTHS_BACK ago, MONTHS_SHOWN months long. */
export function timeline(today: string): Timeline {
    const now = new Date(`${today}T00:00:00Z`);
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS_BACK, 1);
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS_BACK + MONTHS_SHOWN, 1);
    const pos = (iso: string | null, fallback: number): number => {
        const at = iso ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN;
        if (Number.isNaN(at)) return fallback;
        return Math.max(0, Math.min(100, ((at - start) / (end - start)) * 100));
    };
    const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => monthName.format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS_BACK + i, 1))));
    return { pos, months, today: pos(today, 0) };
}

/** Rows that match the search (name or department) and the chosen access type. */
export function filterAccess(items: AccessItem[], query: string, kind: string): AccessItem[] {
    const q = query.trim().toLowerCase();
    return items.filter((i) => (!kind || i.kind === kind) && (!q || `${i.requesterName} ${i.department}`.toLowerCase().includes(q)));
}

/** The first other group that has accesses, to offer when the current one is empty. */
export function nextNonEmpty(current: AccessGroup, counts: Record<AccessGroup, number> | undefined): AccessGroup | undefined {
    return GROUP_ORDER.find((g) => g !== current && (counts?.[g] ?? 0) > 0);
}

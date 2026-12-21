/** Number and duration wording shared by the Reports page. Mirrors backend `report-overview.format.ts`, so the page and the PDF read the same. */

const one = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export const fmtCount = (n: number): string => whole.format(n);

/** "92,7%" or "—" when nothing was measured. */
export const fmtRate = (rate: number | null | undefined): string => (rate == null ? '—' : `${one.format(rate)}%`);

/** Working minutes: "25 mnt" under an hour, "6,2 jam" above. Never days, since a working day is not 24 hours. */
export function fmtWorkMinutes(minutes: number | null | undefined): string {
    if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return '—';
    if (minutes < 1) return '<1 mnt';
    if (minutes < 60) return `${fmtCount(Math.round(minutes))} mnt`;
    return `${one.format(minutes / 60)} jam`;
}

export type DeltaTone = 'good' | 'bad' | 'neutral';
export interface Delta { text: string; tone: DeltaTone }

/** "+12 vs Nov", "-5 vs Nov" or "sama dengan Nov". `better` says which direction is good news. */
export function countDelta(current: number, previous: number, label: string, better: 'up' | 'down' | 'none' = 'none'): Delta {
    const diff = current - previous;
    if (diff === 0) return { text: `sama dengan ${label}`, tone: 'neutral' };
    const good = better === 'none' ? null : (better === 'up') === diff > 0;
    return { text: `${diff > 0 ? '+' : '-'}${fmtCount(Math.abs(diff))} vs ${label}`, tone: good == null ? 'neutral' : good ? 'good' : 'bad' };
}

/** Change of a percentage in points: "+3,1 poin vs Nov". */
export function rateDelta(current: number | null, previous: number | null, label: string): Delta | undefined {
    if (current == null || previous == null) return previous == null && current != null ? { text: `belum ada data ${label}`, tone: 'neutral' } : undefined;
    const diff = Math.round((current - previous) * 10) / 10;
    if (diff === 0) return { text: `sama dengan ${label}`, tone: 'neutral' };
    return { text: `${diff > 0 ? '+' : '-'}${one.format(Math.abs(diff))} poin vs ${label}`, tone: diff > 0 ? 'good' : 'bad' };
}

/** Change in duration: "-1,2 jam vs Nov" (faster) or "+40 mnt vs Nov" (slower). */
export function durationDelta(current: number | null, previous: number | null, label: string): Delta | undefined {
    if (current == null || previous == null) return undefined;
    const diff = current - previous;
    if (Math.abs(diff) < 1) return { text: `sama dengan ${label}`, tone: 'neutral' };
    return { text: `${diff < 0 ? '-' : '+'}${fmtWorkMinutes(Math.abs(diff))} vs ${label}`, tone: diff < 0 ? 'good' : 'bad' };
}

const STATUS_ID: Record<string, string> = {
    TODO: 'Baru', IN_PROGRESS: 'Dikerjakan', WAITING_VENDOR: 'Tunggu vendor', RESOLVED: 'Selesai', CLOSED: 'Ditutup', CANCELLED: 'Dibatalkan',
};
export const statusLabel = (status: string): string => STATUS_ID[status] ?? status.replace(/_/g, ' ').toLowerCase();

const PRIORITY_ID: Record<string, string> = { CRITICAL: 'Blocker', HIGH: 'Urgent', MEDIUM: 'Normal', LOW: 'Low' };
export const priorityLabel = (priority: string): string => PRIORITY_ID[priority] ?? priority;

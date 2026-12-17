/** Pure rules of the "Perangkat & Akses" pages: catalog editing, and how the install week is laid out. */
export interface CatalogField { key: string; label: string; type: 'text' | 'number' | 'select'; required: boolean; options?: string[] }

export interface CatalogDraft {
    code: string;
    name: string;
    category: string;
    spec: string;
    active: boolean;
    displayOrder: number;
    fields: CatalogField[];
}

/** The catalog categories, with the words the page shows for each. */
export const CATALOG_CATEGORIES: ReadonlyArray<readonly [string, string]> = [
    ['LAPTOP', 'Laptop'], ['DESKTOP', 'Desktop'], ['MONITOR', 'Monitor'], ['ACCESSORY', 'Aksesoris'], ['NETWORK', 'Jaringan'], ['SOFTWARE', 'Software'], ['OTHER', 'Lainnya'],
];
export const categoryLabel = (value: string): string => CATALOG_CATEGORIES.find(([v]) => v === value)?.[1] ?? value;

/** The code is typed freely and forced into one shape: uppercase, underscores for spaces, nothing else. */
export const catalogCode = (raw: string): string => raw.toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_]/g, '');

export interface CatalogErrorMap { name?: string; code?: string; fields: Array<string | undefined> }

/** What is wrong with a catalog item, by where the form shows it. */
export function catalogErrorMap(draft: CatalogDraft, existing: Array<{ id: string; code: string }>, editingId?: string): CatalogErrorMap {
    const code = draft.code.trim();
    return {
        name: draft.name.trim() ? undefined : 'Nama barang wajib diisi',
        code: !code ? 'Kode wajib diisi' : existing.some((item) => item.code === code && item.id !== editingId) ? 'Kode sudah dipakai barang lain' : undefined,
        fields: draft.fields.map((field, index) => {
            if (!field.label.trim()) return `Isian tambahan ${index + 1} belum diberi nama`;
            if (field.type === 'select' && (field.options ?? []).filter(Boolean).length === 0) return `Isian "${field.label}" bertipe Pilihan butuh minimal satu opsi`;
            return undefined;
        }),
    };
}

/** What is wrong with a catalog item, in the words the form shows (empty = can be saved). */
export function catalogErrors(draft: CatalogDraft, existing: Array<{ id: string; code: string }>, editingId?: string): string[] {
    const map = catalogErrorMap(draft, existing, editingId);
    return [map.name, map.code, ...map.fields].filter((e): e is string => Boolean(e));
}

const DAY_MS = 86_400_000;
const WIB_OFFSET_MS = 7 * 3_600_000;
const WEEK_DAYS = 7;

const wibDate = (at: Date): string => new Date(at.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);

/** The Monday (YYYY-MM-DD) of the week the given day falls in. */
export function mondayOf(isoDay: string): string {
    const date = new Date(`${isoDay}T00:00:00Z`);
    const sinceMonday = (date.getUTCDay() + 6) % 7;
    return new Date(date.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

export interface WeekEvent { scheduleId: string; start: string | null }

/** Seven days from Monday, each with its events in time order; an event belongs to its WIB day. */
export function groupWeek<T extends WeekEvent>(weekStart: string, events: T[]): Array<{ date: string; events: T[] }> {
    const first = new Date(`${weekStart}T00:00:00Z`).getTime();
    const days = Array.from({ length: WEEK_DAYS }, (_, i) => ({ date: new Date(first + i * DAY_MS).toISOString().slice(0, 10), events: [] as T[] }));
    for (const event of [...events].sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
        if (!event.start) continue;
        const day = days.find((d) => d.date === wibDate(new Date(event.start!)));
        day?.events.push(event);
    }
    return days;
}

/** A technician with this many installs in the week is flagged busy. */
const BUSY_INSTALLS = 3;
export const techLoadClass = (count: number): '' | 'hot' => (count >= BUSY_INSTALLS ? 'hot' : '');

/** How an installation stands on the calendar: each state has its own colour, label and filter. */
export type InstallState = 'ok' | 'wait' | 'moved' | 'live' | 'done';
const STATE_OF_STATUS: Record<string, InstallState> = {
    CONFIRMED: 'ok', PROPOSED: 'wait', PROPOSED_AWAITING_USER: 'wait', RESCHEDULE_REQUESTED: 'moved', IN_PROGRESS: 'live', DONE: 'done',
};
export const installState = (status: string): InstallState => STATE_OF_STATUS[status] ?? 'ok';
export const INSTALL_STATE_LABEL: Record<InstallState, string> = {
    ok: 'Terjadwal', wait: 'Menunggu pemohon', moved: 'Minta jadwal ulang', live: 'Sedang dipasang', done: 'Selesai',
};
/** The order the legend lists the states in: the working day first, the finished last. */
export const INSTALL_STATES: readonly InstallState[] = ['ok', 'wait', 'moved', 'live', 'done'];

/** Up to two initials of a name, for the technician's round badge on an event. */
export const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();

/** The technician with the fewest installs in the week (none counts as zero); a tie goes to the first in the list. */
export function lightestTechnician(technicianIds: string[], load: Array<{ technicianId: string; count: number }>): string | undefined {
    const countOf = new Map(load.map((row) => [row.technicianId, row.count]));
    let best: string | undefined;
    for (const id of technicianIds) {
        if (best === undefined || (countOf.get(id) ?? 0) < (countOf.get(best) ?? 0)) best = id;
    }
    return best;
}

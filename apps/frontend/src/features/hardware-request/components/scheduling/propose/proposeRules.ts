import { buildSlotRange } from '../../../utils/schedule-slot.util';

/** One time offered to the requester, as the form holds it. */
export interface DraftSlot { date: Date; time: string; durationHours: number }
/** An installation a technician already has, to warn about a clash before the server refuses it. */
export interface BusySlot { technicianId: string; start: string | null; end: string | null; title: string }

export const MAX_SLOTS = 3;
export const TIME_CHIPS = ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00'] as const;
export const DURATIONS = [1, 2, 3, 4] as const;
export const DAY_PRESETS: ReadonlyArray<readonly [string, number]> = [['Hari ini', 0], ['Besok', 1], ['Lusa', 2]];

const DEFAULT_TIME = '09:00';
const DEFAULT_HOURS = 1;

export const dayAfter = (from: Date, days: number): Date => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
export const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

/** A new slot: the day after the last one (or tomorrow), at 09:00, one hour. */
export function nextSlot(slots: DraftSlot[], now: Date = new Date()): DraftSlot {
    const last = slots[slots.length - 1];
    return { date: dayAfter(last?.date ?? now, 1), time: DEFAULT_TIME, durationHours: DEFAULT_HOURS };
}

export const endTime = (time: string, hours: number): string => {
    const [h, m = 0] = time.split(':').map(Number);
    return `${String(h + hours).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/** What stops the proposal from being sent, in the words the form shows (empty = it can go). */
export function proposeErrors(input: { itemIds: string[]; technicianId: string; slots: DraftSlot[] }, now: Date = new Date()): string[] {
    const errors: string[] = [];
    if (input.itemIds.length === 0) errors.push('Pilih minimal satu barang yang akan dipasang.');
    if (!input.technicianId) errors.push('Pilih teknisi yang akan memasang.');
    if (input.slots.length === 0) errors.push('Tambahkan minimal satu waktu.');
    input.slots.forEach((slot, i) => {
        if (buildSlotRange(slot.date, slot.time, slot.durationHours).start <= now) errors.push(`Waktu ${i + 1} sudah lewat. Pilih jam atau hari lain.`);
    });
    const keys = input.slots.map((s) => `${s.date.toDateString()} ${s.time}`);
    if (new Set(keys).size < keys.length) errors.push('Ada dua waktu yang sama. Ganti salah satunya.');
    return errors;
}

/** The installation of this technician that overlaps the slot, if any. */
export function clashOf(slot: DraftSlot, technicianId: string, busy: BusySlot[]): BusySlot | undefined {
    const { start, end } = buildSlotRange(slot.date, slot.time, slot.durationHours);
    return busy.find((b) => b.technicianId === technicianId && b.start && b.end
        && start < new Date(b.end) && end > new Date(b.start));
}

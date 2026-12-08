import type { TicketNoteSummary } from './types';

export type NoteOwnership = 'all' | 'mine' | 'shared';
export type NoteSort = 'edited' | 'created';
export type NoteLayout = 'grid' | 'list';
export interface NoteListQuery { search: string; ownership: NoteOwnership; sort: NoteSort }
export interface NoteGroup { label: string; notes: TicketNoteSummary[] }

const DAY_MS = 86_400_000;
const RECENT_DAYS = 7;

export const noteDate = (note: TicketNoteSummary, sort: NoteSort): string | undefined =>
    sort === 'edited' ? note.updatedAt ?? note.createdAt : note.createdAt ?? note.updatedAt;

/** Search (title + preview or server full-content match), ownership tab and sort for the notes overlay. */
export function filterNotes(notes: TicketNoteSummary[], userId: string, query: NoteListQuery): TicketNoteSummary[] {
    const term = query.search.trim().toLowerCase();
    return notes
        .filter(note => query.ownership === 'all' || (query.ownership === 'mine') === (note.createdById === userId))
        .filter(note => !term || note.matchedSearch || `${note.title}\n${note.previewText ?? ''}`.toLowerCase().includes(term))
        .sort((a, b) => time(noteDate(b, query.sort)) - time(noteDate(a, query.sort)));
}

/** "Minggu ini" (last 7 days by the active sort date) and "Lebih lama"; empty groups are dropped. */
export function groupNotes(notes: TicketNoteSummary[], sort: NoteSort, now = new Date()): NoteGroup[] {
    const cutoff = startOfDay(now).getTime() - (RECENT_DAYS - 1) * DAY_MS;
    const recent = notes.filter(note => time(noteDate(note, sort)) >= cutoff);
    const older = notes.filter(note => time(noteDate(note, sort)) < cutoff);
    return [{ label: 'Minggu ini', notes: recent }, { label: 'Lebih lama', notes: older }].filter(group => group.notes.length);
}

/** "Hari ini · 10.42", "Kemarin · 15.02", otherwise "6 Des 2026". */
export function formatNoteDate(value: string | undefined, now = new Date()): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const days = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / DAY_MS);
    const clock = date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    if (days === 0) return `Hari ini · ${clock}`;
    if (days === 1) return `Kemarin · ${clock}`;
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function time(value?: string): number {
    const parsed = value ? new Date(value).getTime() : 0;
    return Number.isNaN(parsed) ? 0 : parsed;
}

function startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

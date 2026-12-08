import { describe, expect, it } from 'vitest';
import { filterNotes, formatNoteDate, groupNotes } from './noteListView';
import type { TicketNoteSummary } from './types';

const note = (id: string, createdById: string, title: string, updatedAt: string, createdAt: string, previewText = '') =>
    ({ id, createdById, title, updatedAt, createdAt, previewText }) as TicketNoteSummary;
const notes = [
    note('a', 'me', 'Diagnosis Oracle', '2026-12-08T03:00:00Z', '2026-12-01T00:00:00Z', 'ORA-12154 di RMW'),
    note('b', 'ops', 'Checklist Office', '2026-12-07T03:00:00Z', '2026-12-07T00:00:00Z', 'reinstall outlook'),
    note('c', 'ops', 'Vendor', '2026-11-20T03:00:00Z', '2026-11-20T00:00:00Z'),
];
const base = { search: '', ownership: 'all' as const, sort: 'edited' as const };

describe('filterNotes', () => {
    it('searches title and preview text case-insensitively and preserves server full-content matches', () => {
        expect(filterNotes(notes, 'me', { ...base, search: 'ora-121' }).map(n => n.id)).toEqual(['a']);
        expect(filterNotes(notes, 'me', { ...base, search: 'OUTLOOK' }).map(n => n.id)).toEqual(['b']);
        const serverMatched = [{ ...notes[2], matchedSearch: true }];
        expect(filterNotes(serverMatched, 'me', { ...base, search: 'beyond-200-chars' }).map(n => n.id)).toEqual(['c']);
        expect(filterNotes(serverMatched, 'me', { ...base, search: 'beyond-200-chars', ownership: 'mine' })).toEqual([]);
    });
    it('splits notes I created from notes shared with me', () => {
        expect(filterNotes(notes, 'me', { ...base, ownership: 'mine' }).map(n => n.id)).toEqual(['a']);
        expect(filterNotes(notes, 'me', { ...base, ownership: 'shared' }).map(n => n.id)).toEqual(['b', 'c']);
    });
    it('sorts by last edit or creation', () => {
        expect(filterNotes(notes, 'me', base).map(n => n.id)).toEqual(['a', 'b', 'c']);
        expect(filterNotes(notes, 'me', { ...base, sort: 'created' }).map(n => n.id)).toEqual(['b', 'a', 'c']);
    });
});

describe('groupNotes', () => {
    it('groups the last 7 days as this week and drops empty groups', () => {
        const groups = groupNotes(notes, 'edited', new Date('2026-12-08T08:00:00Z'));
        expect(groups.map(group => [group.label, group.notes.map(n => n.id)])).toEqual([['Minggu ini', ['a', 'b']], ['Lebih lama', ['c']]]);
        expect(groupNotes(notes.slice(0, 1), 'edited', new Date('2026-12-08T08:00:00Z')).map(group => group.label)).toEqual(['Minggu ini']);
    });
});

describe('formatNoteDate', () => {
    const now = new Date(2026, 11, 8, 15, 0);
    it('uses relative days for today and yesterday', () => {
        expect(formatNoteDate(new Date(2026, 11, 8, 10, 42).toISOString(), now)).toMatch(/^Hari ini · 10[.:]42$/);
        expect(formatNoteDate(new Date(2026, 11, 7, 15, 2).toISOString(), now)).toMatch(/^Kemarin · 15[.:]02$/);
    });
    it('uses a short date otherwise and tolerates missing values', () => {
        expect(formatNoteDate(new Date(2026, 11, 2).toISOString(), now)).toMatch(/2 Des 2026/);
        expect(formatNoteDate(undefined, now)).toBe('');
    });
});

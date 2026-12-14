import { describe, expect, it } from 'vitest';
import { descriptionError, invalidFields, mapSubmitError, validateTicketForm } from '../createTicketValidation';

const base = { title: '', description: '', priority: 'MEDIUM', criticalReason: '' };

describe('validateTicketForm', () => {
    it('flags every empty required field on submit, in form order', () => {
        const errors = validateTicketForm({ ...base, priority: 'CRITICAL' });
        expect(invalidFields(errors)).toEqual(['title', 'description', 'criticalReason']);
        expect(errors.title).toBe('Judul tiket wajib diisi');
    });

    it('does not scold empty fields before the first submit, only too-short text', () => {
        expect(validateTicketForm(base, false)).toEqual({});
        expect(validateTicketForm({ ...base, title: 'abc' }, false)).toEqual({ title: 'Judul tiket minimal 5 karakter' });
    });

    it('requires a critical reason only for CRITICAL priority', () => {
        const filled = { ...base, title: 'Printer mati', description: 'Printer lantai 2 tidak menyala.' };
        expect(validateTicketForm(filled)).toEqual({});
        expect(validateTicketForm({ ...filled, priority: 'CRITICAL' })).toEqual({ criticalReason: 'Jelaskan kenapa tiket ini Blocker' });
        expect(validateTicketForm({ ...filled, priority: 'CRITICAL', criticalReason: 'Produksi berhenti' })).toEqual({});
    });
});

describe('description size', () => {
    it('rejects plain descriptions beyond 5,000 characters', () => {
        expect(descriptionError('a'.repeat(5001), true)).toBeDefined();
    });

    it('limits the typed intro to 5,000 characters, not the cells of a pasted table', () => {
        const table = '| A | B |\n| --- | --- |\n| C | D |\n<!--idesk-sheet {"v":1,"s":[{"f":"#FFFFFF"}],"r":["1,0",""],"m":[]}-->';
        expect(descriptionError(`${'x'.repeat(5000)}\n\n${table}`, true)).toBeUndefined();
        expect(descriptionError(`${'x'.repeat(5001)}\n\n${table}`, true)).toBeDefined();
    });

    it('accepts a medium sheet (200 rows × 7 columns) and refuses a description over 50,000 characters', () => {
        const row = (r: number) => `| ${Array.from({ length: 7 }, (_, c) => `Data baris ${r} kolom ${c}`).join(' | ')} |`;
        const sheet = [row(0), `|${' --- |'.repeat(7)}`, ...Array.from({ length: 200 }, (_, r) => row(r + 1))].join('\n');
        expect(sheet.length).toBeGreaterThan(10_000);
        expect(descriptionError(`Stok gudang:\n\n${sheet}`, true)).toBeUndefined();
        const huge = [row(0), `|${' --- |'.repeat(7)}`, ...Array.from({ length: 400 }, (_, r) => row(r + 1))].join('\n');
        expect(huge.length).toBeGreaterThan(50_000);
        expect(descriptionError(`Stok gudang:\n\n${huge}`, true)).toMatch(/terlalu besar/);
    });

    it('accepts a short table on its own', () => {
        expect(descriptionError('| A | B |\n| --- | --- |', true)).toBeUndefined();
    });
});

describe('mapSubmitError', () => {
    it('maps DTO messages to their fields', () => {
        const { fields } = mapSubmitError({ response: { status: 400, data: { message: ['Title must be at least 5 characters'] } } });
        expect(Object.keys(fields)).toEqual(['title']);
    });

    it('explains a lost connection, an oversized upload and a server failure', () => {
        expect(mapSubmitError(new Error('Network Error')).message).toMatch(/tidak dapat terhubung/i);
        expect(mapSubmitError({ response: { status: 413, data: {} } }).message).toMatch(/lampiran terlalu besar/i);
        expect(mapSubmitError({ response: { status: 503, data: {} } }).message).toMatch(/server sedang bermasalah/i);
    });

    it('keeps the server wording for other rejections', () => {
        expect(mapSubmitError({ response: { status: 409, data: { message: 'Duplikat' } } }).message).toBe('Gagal membuat tiket: Duplikat');
    });
});

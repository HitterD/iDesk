import { extractNoteDocumentText, summarizeNoteDocument, summarizeNoteMessage } from './ticket-note-summary';

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

describe('summarizeNoteDocument', () => {
    it('joins block text with spaces and reports tables', () => {
        const table = { type: 'table', content: [{ type: 'tableRow', content: [
            { type: 'tableHeader', content: [paragraph('Hostname')] }, { type: 'tableHeader', content: [paragraph('IP')] }] }] };
        expect(summarizeNoteDocument({ type: 'doc', content: [paragraph('Ringkasan'), paragraph('Oracle gagal'), table] }))
            .toEqual({ previewText: 'Ringkasan Oracle gagal Hostname IP', hasTable: true });
    });
    it('returns raw text (rendered as text by clients) and no table flag for plain docs', () => {
        expect(summarizeNoteDocument({ type: 'doc', content: [paragraph('<b>x</b>')] })).toEqual({ previewText: '<b>x</b>', hasTable: false });
    });
    it('clips long documents with an ellipsis while extractNoteDocumentText keeps full text', () => {
        const longDoc = { type: 'doc', content: [paragraph(`${'a'.repeat(300)} target-ujung`)] };
        const { previewText } = summarizeNoteDocument(longDoc);
        expect(previewText).toHaveLength(200);
        expect(previewText.endsWith('…')).toBe(true);
        expect(extractNoteDocumentText(longDoc)).toContain('target-ujung');
    });
    it('handles empty documents', () => {
        expect(summarizeNoteDocument({ type: 'doc', content: [] })).toEqual({ previewText: '', hasTable: false });
        expect(summarizeNoteDocument(null)).toEqual({ previewText: '', hasTable: false });
    });
});

describe('summarizeNoteMessage', () => {
    it('flattens a GFM table and drops the divider row', () => {
        expect(summarizeNoteMessage('Rekap:\n\n| PC | Status |\n| --- | :---: |\n| RMW-014 | OK |'))
            .toBe('Rekap: PC · Status RMW-014 · OK');
    });
    it('keeps plain messages', () => {
        expect(summarizeNoteMessage('Halo @Budi')).toBe('Halo @Budi');
        expect(summarizeNoteMessage(undefined)).toBe('');
    });
});

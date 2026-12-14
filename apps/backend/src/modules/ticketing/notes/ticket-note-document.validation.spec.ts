import { MAX_DOCUMENT_NODES, validateNoteDocument } from './ticket-note-document.validation';

/** A pasted Excel sheet as the frontend inserts it (sheet/sheetTiptap.ts): coloured cells, one paragraph each. */
const sheetDoc = (rows: number, columns: number) => ({ type: 'doc', content: [{ type: 'table', content: Array.from({ length: rows }, (_, r) => ({
    type: 'tableRow', content: Array.from({ length: columns }, (_, c) => ({
        type: 'tableCell', attrs: { fill: '#FFC7CE', color: '#9C0006', border: 'top-medium' },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: `R${r + 1}C${c + 1}` }] }],
    })),
})) }] });

describe('validateNoteDocument', () => {
    it('accepts one pasted sheet at the shared 10 000-cell cap (same as chat)', () => {
        expect(() => validateNoteDocument(sheetDoc(1_428, 7), [])).not.toThrow();
        expect(() => validateNoteDocument(sheetDoc(200, 50), [])).not.toThrow();
        expect(() => validateNoteDocument(sheetDoc(10_000, 1), [])).not.toThrow();
    });
    it('still refuses documents over the node cap', () => {
        const paragraphs = Array.from({ length: MAX_DOCUMENT_NODES }, () => ({ type: 'paragraph' }));
        expect(() => validateNoteDocument({ type: 'doc', content: paragraphs }, [])).toThrow('Struktur dokumen tidak valid.');
    });
    it('accepts formatted document text without interpreting it as HTML', () => {
        expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'paragraph', content: [
            { type: 'text', text: '<script>alert(1)</script>', marks: [{ type: 'bold' }] },
        ] }] }, []) ) .not.toThrow();
    });
    it.each(['script', 'iframe', 'html'])('rejects unknown node %s', type => {
        expect(() => validateNoteDocument({ type: 'doc', content: [{ type }] }, [])).toThrow();
    });
    it('rejects externally sourced images', () => {
        expect(() => validateNoteDocument({ type: 'doc', content: [
            { type: 'image', attrs: { src: 'https://evil.example/image.png' } },
        ] }, [])).toThrow();
    });
    it('accepts only note-owned image identifiers', () => {
        const doc = { type: 'doc', content: [{ type: 'image', attrs: { attachmentId: 'image-1' } }] };
        expect(() => validateNoteDocument(doc, ['image-1'])).not.toThrow();
        expect(() => validateNoteDocument(doc, ['image-2'])).toThrow();
    });
    it('accepts the default TipTap paragraph attributes and nullable code language', () => {
        expect(() => validateNoteDocument({ type: 'doc', content: [
            { type: 'paragraph' }, { type: 'codeBlock', attrs: { language: null } },
        ] }, [])).not.toThrow();
    });

    it('rejects event handlers on otherwise valid nodes', () => {
        expect(() => validateNoteDocument({ type: 'doc', content: [
            { type: 'paragraph', attrs: { onclick: 'alert(1)' } },
        ] }, [])).toThrow();
    });
    it('rejects javascript links and unknown marks', () => {
        const text = { type: 'text', text: 'click', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] };
        expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'paragraph', content: [text] }] }, [])).toThrow();
    });
    it('rejects excessively nested input', () => {
        let node: any = { type: 'paragraph' };
        for (let i = 0; i < 30; i++) node = { type: 'blockquote', content: [node] };
        expect(() => validateNoteDocument({ type: 'doc', content: [node] }, [])).toThrow();
    });

    describe('tables', () => {
        const cell = (type: string, text: string, attrs?: Record<string, unknown>) => ({ type, ...(attrs ? { attrs } : {}),
            content: [{ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'bold' }] }] }] });
        const table = (...rows: unknown[][]) => ({ type: 'doc', content: [{ type: 'table', content: rows.map(cells => ({ type: 'tableRow', content: cells })) }] });

        it('accepts TipTap tables with header row and safe cell attributes', () => {
            expect(() => validateNoteDocument(table(
                [cell('tableHeader', 'Hostname', { colspan: 1, rowspan: 1, colwidth: [120], align: null }), cell('tableHeader', 'IP')],
                [cell('tableCell', 'RMW-PC-014', { colspan: 2, rowspan: 1, colwidth: null, align: 'left' })],
            ), [])).not.toThrow();
        });
        it.each([
            ['style', 'color:red'], ['class', 'x'], ['onclick', 'alert(1)'],
        ])('rejects unsafe cell attribute %s', (key, value) => {
            expect(() => validateNoteDocument(table([cell('tableCell', 'a', { [key]: value })]), [])).toThrow();
        });
        it.each([
            ['colspan', 0], ['rowspan', 999], ['colspan', '2'], ['colwidth', 'wide'], ['colwidth', [-1]], ['align', 'justify; color:red'],
        ])('rejects invalid %s value', (key, value) => {
            expect(() => validateNoteDocument(table([cell('tableCell', 'a', { [key]: value })]), [])).toThrow();
        });
        it('rejects table parts outside their table structure', () => {
            expect(() => validateNoteDocument({ type: 'doc', content: [cell('tableCell', 'loose')] }, [])).toThrow();
            expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'table', content: [{ type: 'paragraph' }] }] }, [])).toThrow();
            expect(() => validateNoteDocument(table([{ type: 'paragraph' }]), [])).toThrow();
        });
        it('rejects empty tables, empty rows, empty cells, and cells with direct inline children', () => {
            expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'table' }] }, [])).toThrow();
            expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'table', content: [] }] }, [])).toThrow();
            expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [] }] }] }, [])).toThrow();
            expect(() => validateNoteDocument(table([{ type: 'tableCell', content: [] }]), [])).toThrow();
            expect(() => validateNoteDocument(table([{ type: 'tableCell', content: [{ type: 'text', text: 'inline' }] }]), [])).toThrow();
            expect(() => validateNoteDocument(table([{ type: 'tableHeader', content: [{ type: 'hardBreak' }] }]), [])).toThrow();
        });
        it('rejects table attributes on non-table nodes', () => {
            expect(() => validateNoteDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { colspan: 2 } }] }, [])).toThrow();
        });
    });
});

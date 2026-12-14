import { describe, expect, it } from 'vitest';
import { parseHtmlTable, parseTsv, readClipboardTable } from './sheetClipboard';
import { composeTableMessage, hasMessageTable, sheetToGfm, splitMessageTables } from './gfmTable';
import { sheetToTiptap } from './sheetTiptap';
import { columnCount, bodyRowCount, normalizeSheet } from './sheetTable';

const clipboard = (data: Record<string, string>) => ({ getData: (type: string) => data[type] ?? '' });
const texts = (rows: { text: string }[][]) => rows.map(row => row.map(cell => cell.text));

describe('readClipboardTable', () => {
    it('reads an Excel HTML table, keeps validated formats and drops fonts', () => {
        const html = `<html><head><style>td{color:red}</style></head><body><table>
            <tr><td style="font-weight:700;color:#f00;font-family:Calibri">Hostname</td><td><b>IP</b></td></tr>
            <tr><td style="background:yellow">RMW-PC-014</td><td>10.20.14.37</td></tr></table></body></html>`;
        const table = readClipboardTable(clipboard({ 'text/html': html, 'text/plain': 'ignored' }))!;
        expect(texts(table.rows)).toEqual([['Hostname', 'IP'], ['RMW-PC-014', '10.20.14.37']]);
        expect(table.rows[0].every(cell => cell.bold)).toBe(true);
        expect(table.styled).toBe(true);
        expect(table.rows[0][0]).toEqual({ text: 'Hostname', bold: true, color: '#FF0000' });
        expect(table.rows[1][0]).toEqual({ text: 'RMW-PC-014', fill: '#FFFF00' });
    });
    it('keeps line breaks inside Google Sheets cells and expands colspan', () => {
        const html = '<google-sheets-html-origin><table><tbody><tr><td colspan="2">Gabung</td></tr><tr><td>baris 1<br>baris 2</td><td>x</td></tr></tbody></table>';
        expect(texts(parseHtmlTable(html)!.rows)).toEqual([['Gabung', ''], ['baris 1\nbaris 2', 'x']]);
    });
    it('falls back to TSV with quoted multi-line cells', () => {
        const table = readClipboardTable(clipboard({ 'text/plain': 'PC\tCatatan\r\nRMW-014\t"Cek ""TNS""\nlagi"\r\n' }))!;
        expect(texts(table.rows)).toEqual([['PC', 'Catatan'], ['RMW-014', 'Cek "TNS"\nlagi']]);
    });
    it('ignores ordinary text and single-line tab text unless single-row TSV is explicitly allowed', () => {
        expect(readClipboardTable(clipboard({ 'text/plain': 'halo\nsemua' }))).toBeNull();
        expect(parseTsv('a\tb')).toBeNull();
        expect(readClipboardTable(clipboard({ 'text/html': '<p>bukan tabel</p>', 'text/plain': 'bukan tabel' }))).toBeNull();
    });
    it('parses single-row TSV with 2+ tab-separated cells for explicit table paste', () => {
        expect(texts(parseTsv('PC\tIP', { allowSingleRow: true })!.rows)).toEqual([['PC', 'IP']]);
        expect(texts(readClipboardTable(clipboard({ 'text/plain': 'PC\tIP\tStatus' }), { allowSingleRowTsv: true })!.rows))
            .toEqual([['PC', 'IP', 'Status']]);
        expect(texts(parseTsv('A\t', { allowSingleRow: true })!.rows)).toEqual([['A', '']]);
        expect(texts(parseTsv('A\t\r\n', { allowSingleRow: true })!.rows)).toEqual([['A', '']]);
        expect(parseTsv('\t', { allowSingleRow: true })).toBeNull();
    });
    it('never executes markup from pasted HTML', () => {
        const table = parseHtmlTable('<table><tr><td><img src=x onerror="window.__pwned=1">A<script>window.__pwned=1</script></td><td>B</td></tr></table>')!;
        expect(texts(table.rows)).toEqual([['A', 'B']]);
        expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    });
    it('preserves intentionally selected empty leading, middle, and trailing rows and columns in HTML and TSV', () => {
        const html = `<table>
            <tr><td></td><td></td><td></td><td></td></tr>
            <tr><td></td><td>H1</td><td>H2</td><td></td></tr>
            <tr><td></td><td>V1</td><td>V2</td><td></td></tr>
            <tr><td></td><td></td><td></td><td></td></tr>
        </table>`;
        expect(texts(parseHtmlTable(html)!.rows)).toEqual([
            ['', '', '', ''],
            ['', 'H1', 'H2', ''],
            ['', 'V1', 'V2', ''],
            ['', '', '', ''],
        ]);
        expect(texts(parseTsv('\t\t\t\r\n\tH1\tH2\t\r\n\t\t\t\r\n')!.rows)).toEqual([
            ['', '', '', ''],
            ['', 'H1', 'H2', ''],
            ['', '', '', ''],
        ]);
        expect(texts(parseTsv('A\tB\t\r\n1\t2\t\r\n\t\t\r\n')!.rows)).toEqual([
            ['A', 'B', ''],
            ['1', '2', ''],
            ['', '', ''],
        ]);
    });
    it('reads only the Excel StartFragment..EndFragment range and keeps <style> rules', () => {
        const html = `<html><head><style>.xl65{font-weight:700;color:#FFFFFF;background:#1F4E78}</style></head><body>
            <table><tr><td>OUTSIDE_TABLE</td><td>X</td></tr></table>
            <table>
                <tr><td>BEFORE_FRAGMENT</td><td>Y</td></tr>
                <!--StartFragment-->
                <tr><td class="xl65">NO</td><td class="xl65">DEVICE</td></tr>
                <tr><td>1</td><td>DEV-1</td></tr>
                <!--EndFragment-->
                <tr><td>AFTER_FRAGMENT</td><td>Z</td></tr>
            </table></body></html>`;
        const table = parseHtmlTable(html)!;
        expect(texts(table.rows)).toEqual([['NO', 'DEVICE'], ['1', 'DEV-1']]);
        expect(table.rows[0][0]).toMatchObject({ bold: true, color: '#FFFFFF', fill: '#1F4E78' });
    });
    it('treats Excel mso-ignore:colspan as overflow padding rather than a merge, and strips <br> HTML indent', () => {
        const html = `<style>.xl66{text-align:general}.xl67{background-color:#1F4E78}</style>
            <table>
                <tr><td colspan="3" style="mso-ignore:colspan">Long text</td><td>Next</td></tr>
                <tr><td class="xl66" align="right">100</td><td class="xl67" style="background:#FFC7CE">Line1<br>\r\n    Line2</td><td></td><td>End</td></tr>
            </table>`;
        const table = parseHtmlTable(html)!;
        expect(table.rows[0].map(c => ({ text: c.text, colspan: c.colspan }))).toEqual([
            { text: 'Long text', colspan: undefined },
            { text: '', colspan: undefined },
            { text: '', colspan: undefined },
            { text: 'Next', colspan: undefined },
        ]);
        expect(table.rows[1][0]).toMatchObject({ text: '100', align: 'right' });
        expect(table.rows[1][1]).toMatchObject({ text: 'Line1\nLine2', fill: '#FFC7CE' });
    });
    it('keeps class borders on untouched sides when inline style overrides or clears one side', () => {
        const html = `<style>
            .xl65 { border: 1.0pt solid windowtext; }
            .xl66 { border: 2.0pt solid windowtext; }
            .xl67 { border-top: 2.0pt solid windowtext; border-left: 1.0pt solid windowtext; }
        </style>
        <table>
            <tr>
                <td class="xl65" style="border-top: none">A</td>
                <td class="xl66" style="border-bottom: 1.0pt solid windowtext">B</td>
                <td class="xl67" style="border: none">C</td>
                <td class="xl66" style="border-right-style: none; border-left-width: 0pt">D</td>
            </tr>
            <tr><td>1</td><td>2</td><td>3</td><td>4</td></tr>
        </table>`;
        const table = parseHtmlTable(html)!;
        expect(table.rows[0][0].border).toBe('right-medium bottom-medium left-medium');
        expect(table.rows[0][1].border).toBe('top-thick right-thick bottom-medium left-thick');
        expect(table.rows[0][2].border).toBeUndefined();
        expect(table.rows[0][3].border).toBe('top-thick bottom-thick');
    });
});

describe('normalizeSheet', () => {
    it('pads ragged rows and trims empty trailing rows and columns', () => {
        const table = normalizeSheet([[{ text: 'a' }, { text: 'b' }, { text: '' }], [{ text: 'c' }], [{ text: ' ' }]])!;
        expect(texts(table.rows)).toEqual([['a', 'b'], ['c', '']]);
        expect(columnCount(table)).toBe(2);
        expect(bodyRowCount(table)).toBe(1);
    });
});

describe('GFM tables', () => {
    const table = { rows: [[{ text: 'PC' }, { text: 'Catatan' }], [{ text: 'RMW|014', bold: true }, { text: 'baris 1\nbaris 2' }]] };
    it('round-trips a sheet through GFM, escaping pipes and keeping cell breaks', () => {
        const gfm = sheetToGfm(table);
        expect(gfm).toBe('| PC | Catatan |\n| --- | --- |\n| **RMW\\|014** | baris 1<br>baris 2 |');
        const segments = splitMessageTables(gfm);
        expect(segments).toEqual([{ kind: 'table', table }]);
    });
    it('composes intro text and a table separated by a blank line', () => {
        expect(composeTableMessage('  @Budi cek ini ', table)).toMatch(/^@Budi cek ini\n\n\| PC \| Catatan \|/);
        expect(composeTableMessage('teks saja', null)).toBe('teks saja');
    });
    it('splits text around tables and keeps legacy messages as plain text', () => {
        const segments = splitMessageTables('Hasil:\n| A | B |\n|:---|---:|\n| 1 | 2 |\nSelesai');
        expect(segments.map(segment => segment.kind)).toEqual(['text', 'table', 'text']);
        expect(splitMessageTables('pakai | pipe biasa\n| bukan | tabel |')).toEqual([{ kind: 'text', text: 'pakai | pipe biasa\n| bukan | tabel |' }]);
        expect(hasMessageTable('a | b')).toBe(false);
        expect(hasMessageTable('| A |\n| --- |\n| 1 |')).toBe(true);
    });
    it('round-trips a single-row TSV with trailing empty cell through GFM keeping 2 columns', () => {
        const fromTsv = parseTsv('A\t', { allowSingleRow: true })!;
        expect(texts(fromTsv.rows)).toEqual([['A', '']]);
        const gfm = sheetToGfm(fromTsv);
        expect(gfm).toBe('| A |  |\n| --- | --- |');
        expect(splitMessageTables(gfm)).toEqual([{ kind: 'table', table: fromTsv }]);
        expect(splitMessageTables('| A |  |\n| --- | --- |\n| B |  |')).toEqual([
            { kind: 'table', table: { rows: [[{ text: 'A' }, { text: '' }], [{ text: 'B' }, { text: '' }]] } },
        ]);
    });
    it('rejects a divider whose column count differs from the header', () => {
        expect(splitMessageTables('| A | B |\n| --- |\n| 1 | 2 |')[0].kind).toBe('text');
    });
});

describe('sheetToTiptap', () => {
    it('builds header cells, hard breaks and bold marks', () => {
        const doc = sheetToTiptap({ rows: [[{ text: 'H' }], [{ text: 'a\nb', bold: true }], [{ text: '' }]] });
        expect(doc.content![0].content![0].type).toBe('tableHeader');
        expect(doc.content![1].content![0].content![0].content).toEqual([
            { type: 'text', text: 'a', marks: [{ type: 'bold' }] }, { type: 'hardBreak' }, { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
        ]);
        expect(doc.content![2].content![0].content).toEqual([{ type: 'paragraph' }]);
    });
});

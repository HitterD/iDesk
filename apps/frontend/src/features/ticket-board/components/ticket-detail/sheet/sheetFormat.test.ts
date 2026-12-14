import { describe, expect, it } from 'vitest';
import { parseHtmlTable } from './sheetClipboard';
import { sheetToGfm, splitMessageTables, composeTableMessage } from './gfmTable';
import { applySheetFormat, encodeSheetFormat, exceedsSheetStyleLimit, MAX_SHEET_STYLES, sanitizeBorder, stripSheetFormat } from './sheetFormat';
import { brightenForDark, contrastRatio, DARK_SURFACE, normalizeColor } from './sheetColor';
import { sheetCellStyle } from './sheetCellStyle';
import { sheetToHtml, sheetToTsv } from './sheetExport';
import type { SheetTable } from './sheetTable';

/** Shape of what Excel for Windows puts on the clipboard (class rules + inline overrides). */
const EXCEL_HTML = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style><!--
.xl65 {font-weight:700; color:white; background:#1F4E78; text-align:center; border-bottom:1.0pt solid windowtext;}
.xl66 {color:#9C0006; background:#FFC7CE; mso-pattern:black none; text-align:center;}
.xl67 {font-style:italic; color:windowtext;}
td {font-family:Calibri; color:black}
--></style></head><body><table>
<tr><td colspan=3 class=xl65>Rekap Lt. 2</td></tr>
<tr><td class=xl65>Host</td><td class=xl65>Status</td><td class=xl65>Catatan</td></tr>
<tr><td>PC-014</td><td class=xl66>Gagal</td><td class=xl67>Disk penuh</td></tr>
<tr><td style="text-align:right;color:#C00000">PC-021</td><td>OK</td><td></td></tr>
</table></body></html>`;

describe('Excel HTML clipboard → styled sheet', () => {
    const table = parseHtmlTable(EXCEL_HTML)!;
    it('keeps the grid, merges and validated cell formats', () => {
        expect(table.styled).toBe(true);
        expect(table.rows.map(row => row.map(cell => cell.text))).toEqual([
            ['Rekap Lt. 2', '', ''], ['Host', 'Status', 'Catatan'], ['PC-014', 'Gagal', 'Disk penuh'], ['PC-021', 'OK', '']]);
        expect(table.rows[0][0]).toMatchObject({ colspan: 3, bold: true, fill: '#1F4E78', color: '#FFFFFF', align: 'center', border: 'bottom-medium' });
        expect(table.rows[2][1]).toEqual({ text: 'Gagal', fill: '#FFC7CE', color: '#9C0006', align: 'center' });
        expect(table.rows[2][2]).toEqual({ text: 'Disk penuh', italic: true });
        expect(table.rows[3][0]).toEqual({ text: 'PC-021', align: 'right', color: '#C00000' });
    });
    it('places rowspan cells like a browser and survives the GFM round trip', () => {
        const merged = parseHtmlTable('<table><tr><td rowspan="2" style="background:#DDEBF7">Lt. 2</td><td>A</td></tr><tr><td>B</td></tr></table>')!;
        expect(merged.rows).toEqual([[{ text: 'Lt. 2', fill: '#DDEBF7', rowspan: 2 }, { text: 'A' }], [{ text: '' }, { text: 'B' }]]);
        expect(splitMessageTables(sheetToGfm(merged))).toEqual([{ kind: 'table', table: merged }]);
        expect(splitMessageTables(composeTableMessage('Hasil:', table))).toEqual([{ kind: 'text', text: 'Hasil:' }, { kind: 'table', table }]);
    });
    it('round-trips explicit white fill, black text and merged trailing cells', () => {
        const table = parseHtmlTable('<table><tr><td colspan="2" rowspan="2" style="background-color:#FFFFFF;color:#000000"><b>Rekap</b></td></tr><tr></tr></table>')!;
        expect(table.rows[0][0]).toMatchObject({ fill: '#FFFFFF', color: '#000000', colspan: 2, rowspan: 2, bold: true });
        expect(splitMessageTables(sheetToGfm(table))).toEqual([{ kind: 'table', table }]);
        expect(parseHtmlTable(sheetToHtml(table))).toEqual(table);
    });

    it('stores formats as one comment line after the plain GFM table', () => {
        const gfm = sheetToGfm(table);
        const lines = gfm.split('\n');
        expect(lines).toHaveLength(6);
        expect(lines[5]).toMatch(/^<!--idesk-sheet \{"v":1,/);
        expect(stripSheetFormat(gfm).split('\n')).toHaveLength(5);
    });
    it('keeps bold when it is the only Excel formatting', () => {
        const table = parseHtmlTable('<table><tr><td>a</td><td><b>b</b></td></tr></table>')!;
        expect(table.styled).toBe(true);
        expect(splitMessageTables(sheetToGfm(table))).toEqual([{ kind: 'table', table }]);
    });

    it('plain tables without format keep the old GFM exactly', () => {
        const plain = parseHtmlTable('<table><tr><td>a</td><td>b</td></tr></table>')!;
        expect(plain.styled).toBeUndefined();
        expect(sheetToGfm(plain)).toBe('| a | b |\n| --- | --- |');
    });
});

describe('format validation (hostile input)', () => {
    const base: SheetTable = { rows: [[{ text: 'a' }, { text: 'b' }], [{ text: 'c' }, { text: 'd' }]] };
    const line = (json: string) => `<!--idesk-sheet ${json}-->`;
    it.each([
        ['CSS injection in colour', '{"v":1,"s":[{"f":"red;background:url(x)"}],"r":["1,0",""],"m":[]}'],
        ['expression()', '{"v":1,"s":[{"c":"expression(alert(1))"}],"r":["1,0",""],"m":[]}'],
        ['unknown style key', '{"v":1,"s":[{"style":"color:red"}],"r":["1,0",""],"m":[]}'],
        ['bad align', '{"v":1,"s":[{"a":"justify"}],"r":["1,0",""],"m":[]}'],
        ['bad border', '{"v":1,"s":[{"d":"top-1px solid red"}],"r":["1,0",""],"m":[]}'],
        ['style index out of range', '{"v":1,"s":[{"b":1}],"r":["2,0",""],"m":[]}'],
        ['row too wide', '{"v":1,"s":[{"b":1}],"r":["1*3",""],"m":[]}'],
        ['wrong row count', '{"v":1,"s":[{"b":1}],"r":["1,0"],"m":[]}'],
        ['merge past grid', '{"v":1,"s":[],"r":["",""],"m":[[0,1,2,1]]}'],
        ['merge span 0', '{"v":1,"s":[],"r":["",""],"m":[[0,0,0,1]]}'],
        ['merge huge', '{"v":1,"s":[],"r":["",""],"m":[[0,0,1,999]]}'],
        ['extra top-level key', '{"v":1,"s":[],"r":["",""],"m":[],"x":1}'],
        ['wrong version', '{"v":2,"s":[],"r":["",""],"m":[]}'],
        ['not JSON', '{v:1}'],
        ['prototype pollution', '{"v":1,"s":[{"__proto__":{"b":1}}],"r":["1,0",""],"m":[]}'],
    ])('rejects %s', (_name, json) => {
        expect(applySheetFormat(base, line(json))).toBeNull();
        // The table itself still renders, just without formats.
        const segments = splitMessageTables(`| a | b |\n| --- | --- |\n| c | d |\n${line(json)}`);
        expect(segments).toHaveLength(1);
        expect(segments[0]).toMatchObject({ kind: 'table', table: { rows: [[{ text: 'a' }, { text: 'b' }], [{ text: 'c' }, { text: 'd' }]] } });
    });
    it('rejects a line that tries to close the comment early', () => {
        expect(applySheetFormat(base, '<!--idesk-sheet {"v":1}--><script>x</script>-->')).toBeNull();
    });
    it('accepts a valid line', () => {
        expect(applySheetFormat(base, line('{"v":1,"s":[{"b":1,"f":"#FFC7CE"}],"r":["1,0",""],"m":[[0,0,1,2]]}'))!.rows[0][0])
            .toEqual({ text: 'a', bold: true, fill: '#FFC7CE', rowspan: 2 });
    });
    it('encodes runs and drops invalid fields before storing', () => {
        const dirty = { rows: [[{ text: 'a', fill: 'url(x)', color: '#00ff00', align: 'middle' as never }, { text: 'b' }]], styled: true };
        expect(encodeSheetFormat(dirty)).toBe('');
        const ok = { rows: [[{ text: 'a', fill: '#00FF00' }, { text: 'b', fill: '#00FF00' }, { text: 'c' }]], styled: true };
        expect(encodeSheetFormat(ok)).toBe('<!--idesk-sheet {"v":1,"s":[{"f":"#00FF00"}],"r":["1*2,0"],"m":[]}-->');
    });
    it('clamps a table past the style cap to MAX_SHEET_STYLES distinct styles, still a valid line', () => {
        // 25 rows × 44 columns, each cell a different fill: more styles than one format line may carry.
        const columns = 44;
        const fillOf = (index: number) => `#${index.toString(16).padStart(6, '0').toUpperCase()}`;
        const rows = Array.from({ length: 25 }, (_, r) => Array.from({ length: columns }, (_, c) => ({ text: `${r * columns + c + 1}`, fill: fillOf(r * columns + c + 1) })));
        const at = (index: number) => [Math.floor(index / columns), index % columns] as const;
        const table = { rows, styled: true };
        expect(exceedsSheetStyleLimit(table)).toBe(true);
        expect(exceedsSheetStyleLimit({ rows: rows.slice(0, Math.floor(MAX_SHEET_STYLES / columns)), styled: true })).toBe(false);
        const line = encodeSheetFormat(table);
        const json = JSON.parse(/^<!--idesk-sheet (\{.*\})-->$/.exec(line)![1]);
        expect(json.s).toHaveLength(MAX_SHEET_STYLES);
        // The excess cells lose only their own look; the table text and the kept styles still apply.
        const parsed = applySheetFormat({ rows: rows.map(row => row.map(({ text }) => ({ text }))) }, line)!;
        expect(parsed).not.toBeNull();
        const cell = (index: number) => { const [r, c] = at(index); return parsed.rows[r][c]; };
        expect(cell(0).fill).toBe(fillOf(1));
        expect(cell(MAX_SHEET_STYLES - 1).fill).toBe(fillOf(MAX_SHEET_STYLES));
        expect(cell(MAX_SHEET_STYLES).fill).toBeUndefined();
    });
    it('keeps merge-only tables under the cap without a single style', () => {
        const table = { rows: [[{ text: 'A', colspan: 2 }, { text: '' }]], styled: true };
        expect(exceedsSheetStyleLimit(table)).toBe(false);
        expect(encodeSheetFormat(table)).toBe('<!--idesk-sheet {"v":1,"s":[],"r":[""],"m":[[0,0,2,1]]}-->');
    });
    it('normalises border tokens and colours', () => {
        expect(sanitizeBorder('bottom-thick top-medium')).toBe('top-medium bottom-thick');
        expect(sanitizeBorder('top-thin')).toBeNull();
        expect(sanitizeBorder('top-medium top-thick')).toBeNull();
        expect(normalizeColor('rgb(255, 199, 206)')).toBe('#FFC7CE');
        expect(normalizeColor('#abc')).toBe('#AABBCC');
        expect(normalizeColor('windowtext')).toBeNull();
        expect(normalizeColor('rgba(0,0,0,0)')).toBeNull();
        expect(normalizeColor('var(--x)')).toBeNull();
    });
});

describe('render and copy', () => {
    it('style object only carries validated values; dark text is lifted for contrast', () => {
        const style = sheetCellStyle({ color: '#1F4E78', bold: true, border: 'bottom-thick' }) as Record<string, unknown>;
        expect(style).toMatchObject({ color: '#1F4E78', fontWeight: 700, borderBottom: '3px solid currentColor' });
        expect(contrastRatio(style['--sheet-fg-dark'] as string, DARK_SURFACE)).toBeGreaterThanOrEqual(4.5);
        expect(brightenForDark('#9C0006', '#FFC7CE')).toBe('#9C0006');
        expect(sheetCellStyle({ fill: 'red;x' })).toBeUndefined();
    });
    it('copies clean HTML (no theme colours) and TSV', () => {
        const table = parseHtmlTable(EXCEL_HTML)!;
        const html = sheetToHtml(table);
        expect(html).toContain('<td colspan="3" style="background:#1F4E78;color:#FFFFFF;font-weight:700;text-align:center;border-bottom:1.0pt solid windowtext">Rekap Lt. 2</td>');
        expect(html).not.toMatch(/hsl|var\(|idesk/);
        expect(sheetToTsv(table).split('\n')[2]).toBe('PC-014\tGagal\tDisk penuh');
        const xss = sheetToHtml({ rows: [[{ text: '<img src=x onerror=alert(1)>' }, { text: 'a\nb' }]] });
        expect(xss).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(sheetToTsv({ rows: [[{ text: 'a\tb' }, { text: 'say "hi"' }]] })).toBe('"a\tb"\t"say ""hi"""');
    });
    it('keeps the full column width in TSV by exporting covered merge cells as empty placeholders', () => {
        // Grids are always padded by normalizeSheet: the cell covered by the colspan stays as ''.
        const table: SheetTable = { styled: true, rows: [
            [{ text: 'Rekap', colspan: 2, bold: true }, { text: '' }, { text: '' }],
            [{ text: 'PC-014' }, { text: 'Gagal' }, { text: 'OK' }],
        ] };
        // Excel has no merge in plain text: dropping the covered cells would shift 'OK' into column 2.
        expect(sheetToTsv(table)).toBe('Rekap\t\t\nPC-014\tGagal\tOK');
    });
});

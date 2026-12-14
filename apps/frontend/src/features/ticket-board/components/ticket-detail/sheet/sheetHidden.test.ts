import { describe, expect, it } from 'vitest';
import { parseHtmlTable } from './sheetClipboard';
import { EXCEL_HTML } from './excelClipboard.fixture';

const texts = (html: string) => parseHtmlTable(html)!.rows.map(row => row.map(cell => cell.text));

describe('hidden Excel rows and columns', () => {
    it('drops display:none / height=0 / mso-height-source:userset;height:0 rows and the hidden <col>', () => {
        expect(texts(EXCEL_HTML)).toEqual([
            ['No', 'Barang', 'Stok'],
            ['1', 'Kertas A4', '120'],
            ['3', 'Tinta Hitam', '15'],
        ]);
    });

    it('keeps the format of the visible cells', () => {
        const table = parseHtmlTable(EXCEL_HTML)!;
        expect(table.styled).toBe(true);
        expect(table.rows[0][0]).toMatchObject({ bold: true, fill: '#4472C4', align: 'center' });
        expect(table.rows[2][1]).toMatchObject({ fill: '#FFC7CE', color: '#9C0006' });
    });

    it('drops a column hidden only through display:none cells (no <col>)', () => {
        const html = `<table><tr><td>A</td><td style="display:none">x</td><td>B</td></tr>
            <tr><td>1</td><td style="display:none">y</td><td>2</td></tr></table>`;
        expect(texts(html)).toEqual([['A', 'B'], ['1', '2']]);
    });

    it('hides rows through an Excel class rule as well', () => {
        const html = `<style>.xl70 {mso-height-source:userset; height:0pt}</style><table>
            <tr><td>A</td><td>B</td></tr><tr class=xl70><td>tersembunyi</td><td>z</td></tr><tr><td>C</td><td>D</td></tr></table>`;
        expect(texts(html)).toEqual([['A', 'B'], ['C', 'D']]);
    });

    it('shrinks a merge across a hidden row and keeps visible rows with an ordinary height', () => {
        const html = `<table><tr height=20 style="height:15pt"><td rowspan=3>Gabung</td><td>a</td></tr>
            <tr height=0 style="display:none"><td>b</td></tr><tr><td>c</td></tr></table>`;
        const table = parseHtmlTable(html)!;
        expect(table.rows.map(row => row.map(cell => cell.text))).toEqual([['Gabung', 'a'], ['', 'c']]);
        expect(table.rows[0][0].rowspan).toBe(2);
    });

    it('promotes a merge anchor from a hidden row/column to its first visible cell', () => {
        const html = `<table>
            <col width=0 style="display:none"><col width=64><col width=64>
            <tr height=0 style="display:none"><td colspan=2 rowspan=2 style="background:#DDEBF7">Gabung</td><td>h</td></tr>
            <tr><td>v1</td></tr>
            <tr><td>hid</td><td>v2</td><td>v3</td></tr>
        </table>`;
        const table = parseHtmlTable(html)!;
        expect(table.rows.map(row => row.map(cell => cell.text))).toEqual([
            ['Gabung', 'v1'],
            ['v2', 'v3'],
        ]);
        expect(table.rows[0][0]).toMatchObject({ text: 'Gabung', fill: '#DDEBF7' });
    });
});

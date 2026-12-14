import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Schema } from '@tiptap/pm/model';
import { Slice, Fragment } from '@tiptap/pm/model';
import { handleCopy } from './sheetCopy';
import { MessageWithTables } from './SheetTableView';
import { composeTableMessage, sheetToGfm, splitIntroAndTable } from './gfmTable';
import { sheetToTiptap } from './sheetTiptap';
import { noteClipboardText } from './sheetTiptapClipboard';
import { renderCellFormat } from './sheetTiptapCells';
import type { SheetTable } from './sheetTable';

const STYLED: SheetTable = { styled: true, rows: [
    [{ text: 'Rekap', colspan: 2, bold: true, fill: '#1F4E78', color: '#FFFFFF', align: 'center' }, { text: '' }],
    [{ text: 'PC-014' }, { text: 'Gagal', fill: '#FFC7CE', color: '#9C0006' }],
] };

function copyEvent() {
    const data: Record<string, string> = {};
    const event = new Event('copy', { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { setData: (type: string, value: string) => { data[type] = value; } } });
    return { event, data };
}

afterEach(() => { cleanup(); document.getSelection()?.removeAllRanges(); });

describe('copy out of a rendered sheet', () => {
    it('writes clean Excel HTML + TSV, without row numbers or theme colours', () => {
        const { container } = render(<div className="chat-bubble"><MessageWithTables content={`Hasil:\n\n${sheetToGfm(STYLED)}`}
            renderText={(text, key) => <p key={key}>{text}</p>} /><span className="chat-meta">09.20</span></div>);
        const range = document.createRange();
        range.selectNodeContents(container.firstChild!);
        document.getSelection()!.addRange(range);
        const { event, data } = copyEvent();
        handleCopy(event);
        expect(event.defaultPrevented).toBe(true);
        expect(data['text/plain']).toBe('Hasil:\n\nRekap\t\nPC-014\tGagal');
        expect(data['text/html']).toContain('<td colspan="2" style="background:#1F4E78;color:#FFFFFF;font-weight:700;text-align:center">Rekap</td>');
        expect(data['text/html']).toContain('<td style="background:#FFC7CE;color:#9C0006">Gagal</td>');
        expect(data['text/html']).not.toMatch(/09\.20|sheet-rn|hsl\(|var\(/);
    });
    it('preserves an empty final column in the copied TSV', () => {
        const { container } = render(<MessageWithTables content={'| A | B |\n| --- | --- |\n| C |  |'} renderText={() => null} />);
        const range = document.createRange();
        range.selectNode(container.querySelector('table')!);
        document.getSelection()!.addRange(range);
        const { event, data } = copyEvent();
        handleCopy(event);
        expect(data['text/plain']).toBe('A\tB\nC\t');
    });

    it('leaves copies outside sheets to the browser', () => {
        const { container } = render(<p>teks biasa</p>);
        const range = document.createRange();
        range.selectNodeContents(container.firstChild!);
        document.getSelection()!.addRange(range);
        const { event } = copyEvent();
        handleCopy(event);
        expect(event.defaultPrevented).toBe(false);
    });
    it('renders validated inline styles only', () => {
        const { container } = render(<MessageWithTables content={sheetToGfm(STYLED)} renderText={() => null} />);
        const cell = container.querySelector('td[data-r="1"][data-c="1"]') as HTMLElement;
        expect(cell.style.backgroundColor).toBe('rgb(255, 199, 206)');
        expect(cell.style.getPropertyValue('--sheet-fg-dark')).toMatch(/^#[0-9A-F]{6}$/);
        expect(container.querySelector('td[data-r="0"][data-c="0"]')!.getAttribute('colspan')).toBe('2');
        expect(container.querySelector('td[data-r="0"][data-c="1"]')).toBeNull();
        expect(container.querySelector('.sheet-rn')).toBeNull();
    });

    it('renders no synthetic row numbers while preserving numeric data cells', () => {
        const numeric = { styled: true, rows: [[{ text: 'NO' }, { text: 'DEVICE' }], [{ text: '1' }, { text: 'PC-1' }], [{ text: '2' }, { text: 'PC-2' }]] };
        const { container } = render(<MessageWithTables content={sheetToGfm(numeric)} renderText={() => null} />);
        expect(container.querySelector('.sheet-rn')).toBeNull();
        expect(Array.from(container.querySelectorAll('tr')).map(tr => Array.from(tr.children).map(td => td.textContent))).toEqual([
            ['NO', 'DEVICE'],
            ['1', 'PC-1'],
            ['2', 'PC-2'],
        ]);
    });

    it('copies a partial merged block preserving colspan, clamped rowspan, styles, and TSV alignment', () => {
        const summary: SheetTable = { styled: true, rows: [
            [{ text: 'NO' }, { text: 'DEVICE' }, { text: 'PAC', colspan: 2 }, { text: '' }],
            [{ text: '1' }, { text: 'DEV-1' }, { text: 'P1' }, { text: 'S1' }],
            [{ text: 'TOTAL', colspan: 2, rowspan: 2, fill: '#DDEBF7', align: 'center' }, { text: '' }, { text: 'PAC Sum', colspan: 2 }, { text: '' }],
            [{ text: '' }, { text: '' }, { text: 'All' }, { text: '95%', fill: '#FFC7CE', color: '#9C0006' }],
        ] };
        const { container } = render(<MessageWithTables content={sheetToGfm(summary)} renderText={() => null} />);
        const rows = container.querySelectorAll('tbody tr');
        const range = document.createRange();
        range.setStartBefore(rows[2].firstChild!);
        range.setEndAfter(rows[3].lastChild!);
        document.getSelection()!.addRange(range);
        const { event, data } = copyEvent();
        handleCopy(event);
        expect(event.defaultPrevented).toBe(true);
        expect(data['text/plain']).toBe('TOTAL\t\tPAC Sum\t\n\t\tAll\t95%');
        expect(data['text/html']).toContain('<td colspan="2" rowspan="2" style="background:#DDEBF7;text-align:center">TOTAL</td>');
        expect(data['text/html']).toContain('<td colspan="2">PAC Sum</td>');
        expect(data['text/html']).toContain('<td style="background:#FFC7CE;color:#9C0006">95%</td>');
        expect(data['text/html']).not.toContain('DEV-1');
        expect(data['text/html']).not.toMatch(/sheet-rn|idesk-sheet|hsl\(|var\(/);
    });

    it('clamps rowspan to 1 when only the anchor row of a vertical merge is selected, and merges multi-range selections', () => {
        const merged: SheetTable = { styled: true, rows: [
            [{ text: 'A', rowspan: 2, fill: '#DDEBF7' }, { text: 'B' }],
            [{ text: '' }, { text: 'C' }],
        ] };
        const { container } = render(<MessageWithTables content={sheetToGfm(merged)} renderText={() => null} />);
        const r0 = container.querySelectorAll('tbody tr')[0];
        const range = document.createRange();
        range.selectNodeContents(r0);
        document.getSelection()!.addRange(range);
        const { event, data } = copyEvent();
        handleCopy(event);
        expect(data['text/html']).not.toContain('rowspan');
        expect(data['text/plain']).toBe('A\tB');

        document.getSelection()!.removeAllRanges();
        const r1 = container.querySelectorAll('tbody tr')[1];
        const range1 = document.createRange();
        range1.selectNodeContents(r0);
        const range2 = document.createRange();
        range2.selectNodeContents(r1);
        const origGetSelection = document.getSelection;
        document.getSelection = (() => ({
            isCollapsed: false,
            rangeCount: 2,
            getRangeAt: (i: number) => (i === 0 ? range1 : range2),
            removeAllRanges: () => {},
        })) as unknown as typeof document.getSelection;
        try {
            const multi = copyEvent();
            handleCopy(multi.event);
            expect(multi.data['text/html'].match(/<table/g)).toHaveLength(1);
            expect(multi.data['text/html']).toContain('rowspan="2"');
            expect(multi.data['text/plain']).toBe('A\tB\n\tC');
        } finally {
            document.getSelection = origGetSelection;
        }
    });

    it('uses each range own table context across text+table and multi-table selections, and skips plain text', () => {
        const t1: SheetTable = { styled: true, rows: [[{ text: 'T1-A', fill: '#DDEBF7' }, { text: 'T1-B' }]] };
        const t2: SheetTable = { styled: true, rows: [[{ text: 'T2-A', fill: '#FFC7CE', color: '#9C0006' }, { text: 'T2-B' }]] };
        const { container } = render(
            <div>
                <p id="intro">Pengantar</p>
                <p id="outro">Penutup</p>
                <div id="m1"><MessageWithTables content={sheetToGfm(t1)} renderText={() => null} /></div>
                <div id="m2"><MessageWithTables content={sheetToGfm(t2)} renderText={() => null} /></div>
            </div>,
        );
        const introRange = document.createRange();
        introRange.selectNodeContents(container.querySelector('#intro')!);
        const outroRange = document.createRange();
        outroRange.selectNodeContents(container.querySelector('#outro')!);
        const r1 = document.createRange();
        r1.selectNodeContents(container.querySelector('#m1 tbody tr')!);
        const r2 = document.createRange();
        r2.selectNodeContents(container.querySelector('#m2 tbody tr')!);

        const origGetSelection = document.getSelection;
        const withRanges = (ranges: Range[]) => {
            document.getSelection = (() => ({
                isCollapsed: false,
                rangeCount: ranges.length,
                getRangeAt: (i: number) => ranges[i],
                removeAllRanges: () => {},
            })) as unknown as typeof document.getSelection;
        };
        try {
            // Range 0 = plain text, Range 1 = cells inside table 2
            withRanges([introRange, r2]);
            const textAndTable = copyEvent();
            handleCopy(textAndTable.event);
            expect(textAndTable.event.defaultPrevented).toBe(true);
            expect(textAndTable.data['text/plain']).toBe('Pengantar\nT2-A\tT2-B');
            expect(textAndTable.data['text/html']).toContain('background:#FFC7CE;color:#9C0006');
            expect(textAndTable.data['text/html']).not.toMatch(/sheet-rn|hsl\(|var\(/);

            // Range 0 = cells inside table 1, Range 1 = cells inside table 2
            withRanges([r1, r2]);
            const twoTables = copyEvent();
            handleCopy(twoTables.event);
            expect(twoTables.event.defaultPrevented).toBe(true);
            expect(twoTables.data['text/plain']).toBe('T1-A\tT1-B\nT2-A\tT2-B');
            expect(twoTables.data['text/html']).toContain('background:#DDEBF7');
            expect(twoTables.data['text/html']).toContain('background:#FFC7CE;color:#9C0006');

            // Multi-range plain text only: never intercepted
            withRanges([introRange, outroRange]);
            const plainOnly = copyEvent();
            handleCopy(plainOnly.event);
            expect(plainOnly.event.defaultPrevented).toBe(false);
        } finally {
            document.getSelection = origGetSelection;
        }
    });
});

describe('description with a table', () => {
    it('splits back into the typed text and the table', () => {
        const body = composeTableMessage('Printer lantai 2', STYLED);
        expect(splitIntroAndTable(body)).toEqual({ text: 'Printer lantai 2', table: STYLED });
        expect(splitIntroAndTable(sheetToGfm(STYLED))).toEqual({ text: '', table: STYLED });
        expect(splitIntroAndTable('a | b biasa')).toEqual({ text: 'a | b biasa', table: null });
        const twoTables = `${sheetToGfm(STYLED)}\n\n${sheetToGfm(STYLED)}`;
        expect(splitIntroAndTable(twoTables)).toEqual({ text: twoTables, table: null });
    });
});

describe('note document (TipTap)', () => {
    it('keeps merges, formats and italic for styled tables', () => {
        const doc = sheetToTiptap({ ...STYLED, rows: [STYLED.rows[0], [{ text: 'x', italic: true, border: 'bottom-thick' }, { text: 'y' }]] });
        expect(doc.content![0].content).toHaveLength(1);
        expect(doc.content![0].content![0]).toMatchObject({ type: 'tableCell', attrs: { colspan: 2, align: 'center', fill: '#1F4E78', color: '#FFFFFF' } });
        expect(doc.content![1].content![0]).toMatchObject({ attrs: { border: 'bottom-thick' } });
        expect(doc.content![1].content![0].content![0].content![0].marks).toEqual([{ type: 'italic' }]);
    });
    it('renders cell attributes from validated values only', () => {
        expect(renderCellFormat({ align: 'center', fill: '#FFC7CE', color: '#9C0006' })).toMatchObject({ 'data-align': 'center', 'data-fill': '#FFC7CE', 'data-color': '#9C0006', class: 'has-fg' });
        expect(renderCellFormat({ align: 'justify', fill: 'red;background:url(x)', color: 'expression(1)', border: '1px solid' })).toEqual({});
    });
    it('copies tables as TSV text including empty placeholders for merged cells', () => {
        const schema = new Schema({ nodes: {
            doc: { content: 'block+' }, text: { group: 'inline' }, paragraph: { group: 'block', content: 'inline*' }, hardBreak: { group: 'inline', inline: true },
            table: { group: 'block', content: 'tableRow+' }, tableRow: { content: 'tableCell+' },
            tableCell: { content: 'block+', attrs: { colspan: { default: 1 }, rowspan: { default: 1 } } },
        } });
        const p = (text: string) => schema.node('paragraph', null, text ? [schema.text(text)] : []);
        const cell = (text: string, attrs?: Record<string, number>) => schema.node('tableCell', attrs ?? null, [p(text)]);
        const table = schema.node('table', null, [
            schema.node('tableRow', null, [cell('Rekap', { colspan: 2 }), cell('Info')]),
            schema.node('tableRow', null, [cell('1'), cell('two\tcells'), cell('OK')]),
        ]);
        expect(noteClipboardText(new Slice(Fragment.from([p('Intro'), table]), 0, 0))).toBe('Intro\nRekap\t\tInfo\n1\t"two\tcells"\tOK');
    });
});

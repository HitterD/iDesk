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
        expect(renderCellFormat({ fill: '#FFC7CE', color: '#9C0006' })).toMatchObject({ 'data-fill': '#FFC7CE', 'data-color': '#9C0006', class: 'has-fg' });
        expect(renderCellFormat({ fill: 'red;background:url(x)', color: 'expression(1)', border: '1px solid' })).toEqual({});
    });
    it('copies tables as TSV text', () => {
        const schema = new Schema({ nodes: {
            doc: { content: 'block+' }, text: { group: 'inline' }, paragraph: { group: 'block', content: 'inline*' }, hardBreak: { group: 'inline', inline: true },
            table: { group: 'block', content: 'tableRow+' }, tableRow: { content: 'tableCell+' }, tableCell: { content: 'block+' },
        } });
        const p = (text: string) => schema.node('paragraph', null, text ? [schema.text(text)] : []);
        const cell = (text: string) => schema.node('tableCell', null, [p(text)]);
        const table = schema.node('table', null, [schema.node('tableRow', null, [cell('A'), cell('B')]), schema.node('tableRow', null, [cell('1'), cell('two\tcells')])]);
        expect(noteClipboardText(new Slice(Fragment.from([p('Intro'), table]), 0, 0))).toBe('Intro\nA\tB\n1\t"two\tcells"');
    });
});

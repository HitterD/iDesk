import type { JSONContent } from '@tiptap/react';
import { cleanCellFormat } from './sheetFormat';
import { coveredCells, type SheetCell, type SheetTable } from './sheetTable';

/**
 * TipTap table JSON for a sheet: `\n` as hard breaks, bold / italic as marks. Plain tables use the
 * first row as header cells. Styled (Excel) tables keep every row as data cells with merges
 * (colspan / rowspan, covered cells omitted) and the validated cell format as attributes.
 */
export function sheetToTiptap(table: SheetTable): JSONContent {
    const covered = coveredCells(table);
    return { type: 'table', content: table.rows.map((row, r) => ({
        type: 'tableRow',
        content: row.flatMap((cell, c) => covered.has(`${r}:${c}`) ? [] : [{
            type: !table.styled && r === 0 ? 'tableHeader' : 'tableCell',
            ...(table.styled ? cellAttrs(cell) : {}),
            content: [paragraph(cell, Boolean(table.styled))],
        }]),
    })).filter(row => row.content.length) };
}

function cellAttrs(cell: SheetCell): { attrs?: Record<string, unknown> } {
    const format = cleanCellFormat(cell);
    const attrs = {
        ...((cell.colspan ?? 1) > 1 ? { colspan: cell.colspan } : {}),
        ...((cell.rowspan ?? 1) > 1 ? { rowspan: cell.rowspan } : {}),
        ...(format.align ? { align: format.align } : {}),
        ...(format.fill ? { fill: format.fill } : {}),
        ...(format.color ? { color: format.color } : {}),
        ...(format.border ? { border: format.border } : {}),
    };
    return Object.keys(attrs).length ? { attrs } : {};
}

function paragraph(cell: SheetCell, styled: boolean): JSONContent {
    const marks = [...(cell.bold ? [{ type: 'bold' }] : []), ...(styled && cell.italic ? [{ type: 'italic' }] : [])];
    const content: JSONContent[] = [];
    cell.text.split('\n').forEach((line, index) => {
        if (index > 0) content.push({ type: 'hardBreak' });
        if (line) content.push({ type: 'text', text: line, ...(marks.length ? { marks } : {}) });
    });
    return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

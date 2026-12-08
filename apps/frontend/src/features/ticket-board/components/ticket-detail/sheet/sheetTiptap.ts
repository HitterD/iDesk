import type { JSONContent } from '@tiptap/react';
import type { SheetCell, SheetTable } from './sheetTable';

/** TipTap table JSON for a sheet: first row as header cells, `\n` as hard breaks, bold kept. */
export function sheetToTiptap(table: SheetTable): JSONContent {
    return { type: 'table', content: table.rows.map((row, index) => ({
        type: 'tableRow',
        content: row.map(cell => ({ type: index === 0 ? 'tableHeader' : 'tableCell', content: [paragraph(cell)] })),
    })) };
}

function paragraph(cell: SheetCell): JSONContent {
    const content: JSONContent[] = [];
    cell.text.split('\n').forEach((line, index) => {
        if (index > 0) content.push({ type: 'hardBreak' });
        if (line) content.push({ type: 'text', text: line, ...(cell.bold ? { marks: [{ type: 'bold' }] } : {}) });
    });
    return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

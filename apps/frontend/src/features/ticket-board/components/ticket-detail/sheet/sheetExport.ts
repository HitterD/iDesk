import { exportCellCss } from './sheetCellStyle';
import type { MessageSegment } from './gfmTable';
import { coveredCells, type SheetCell, type SheetTable } from './sheetTable';

/**
 * Clipboard export of sheets: clean `text/html` Excel understands (only the cell's own format,
 * never the theme's background or text colour) and `text/plain` TSV.
 */
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, ch => ESCAPES[ch]);
/** Same line break Excel writes inside a copied cell. */
const CELL_BREAK = '<br style="mso-data-placement:same-cell">';

/** Cell positions to export; all cells when omitted. */
export type CellPick = (row: number, col: number) => boolean;

export function sheetToHtml(table: SheetTable, pick?: CellPick): string {
    const covered = coveredCells(table);
    const header = !table.styled;
    const rows = table.rows.map((row, r) => {
        const cells = row.flatMap((cell, c) => {
            if (covered.has(`${r}:${c}`) || (pick && !pick(r, c))) return [];
            return [exportCell(header && r === 0 ? { ...cell, bold: true } : cell, pick ? undefined : cell)];
        });
        // A row covered entirely by an earlier rowspan must still occupy its row in Excel.
        return cells.length || !pick ? `<tr>${cells.join('')}</tr>` : '';
    }).filter(Boolean);
    return rows.length ? `<table style="border-collapse:collapse">${rows.join('')}</table>` : '';
}

function exportCell(cell: SheetCell, spans?: SheetCell): string {
    const css = exportCellCss(cell);
    const attrs = [
        spans?.colspan ? ` colspan="${spans.colspan}"` : '',
        spans?.rowspan ? ` rowspan="${spans.rowspan}"` : '',
        css ? ` style="${escapeHtml(css)}"` : '',
    ].join('');
    return `<td${attrs}>${cell.text.split('\n').map(escapeHtml).join(CELL_BREAK)}</td>`;
}

/**
 * TSV like Excel writes it: cells with tabs, newlines or quotes are quoted with doubled quotes.
 * A cell hidden under a merge stays in as an empty placeholder, so every row keeps the table's
 * column width — Excel has no merge syntax in plain text, and skipping the covered cells would
 * shift the following columns of that row to the left.
 */
export function sheetToTsv(table: SheetTable, pick?: CellPick): string {
    return table.rows.map((row, r) => row.flatMap((cell, c) => (pick && !pick(r, c) ? [] : [tsvCell(cell.text)])))
        .filter(row => row.length).map(row => row.join('\t')).join('\n');
}

const tsvCell = (text: string): string => /[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

/** Whole clipboard document; the charset meta keeps non-ASCII text intact in Excel. */
export const htmlDocument = (body: string): string =>
    `<html><head><meta charset="utf-8"></head><body>${body}</body></html>`;

/** A message body (text + GFM tables) as clipboard HTML and plain text, tables as Excel cells / TSV. */
export function messageToClipboard(segments: MessageSegment[]): { html: string; text: string } {
    const html = segments.map(segment => segment.kind === 'table'
        ? sheetToHtml(segment.table)
        : `<p>${escapeHtml(segment.text).replace(/\n/g, '<br>')}</p>`).join('');
    const text = segments.map(segment => segment.kind === 'table' ? sheetToTsv(segment.table) : segment.text).join('\n\n');
    return { html: htmlDocument(html), text };
}

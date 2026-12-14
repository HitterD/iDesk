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

/** Selected `"row:col"` cell keys; all cells when omitted. */
export type CellPick = Set<string>;

interface PickedLayout {
    rows: Set<number>;
    covered: Set<string>;
    spans: Map<string, Pick<SheetCell, 'colspan' | 'rowspan'>>;
}

function resolvePickedLayout(table: SheetTable, picked: CellPick): PickedLayout {
    const tableCovered = coveredCells(table);
    const rows = new Set<number>();
    table.rows.forEach((row, r) => {
        if (row.some((_, c) => picked.has(`${r}:${c}`))) rows.add(r);
    });
    const maxRow = rows.size ? Math.max(...rows) : -1;
    // A row completely covered by an earlier rowspan has no DOM cells to pick; include it when bridged by a picked merge.
    Array.from(rows).forEach(r => table.rows[r].forEach((cell, c) => {
        if (!picked.has(`${r}:${c}`)) return;
        for (let dr = 1; dr < (cell.rowspan ?? 1) && r + dr <= maxRow; dr += 1) {
            if (table.rows[r + dr].every((_, cc) => tableCovered.has(`${r + dr}:${cc}`))) rows.add(r + dr);
        }
    }));
    const covered = new Set<string>();
    const spans = new Map<string, Pick<SheetCell, 'colspan' | 'rowspan'>>();
    table.rows.forEach((row, r) => {
        if (!rows.has(r)) return;
        row.forEach((cell, c) => {
            if (!picked.has(`${r}:${c}`)) return;
            const cs = cell.colspan ?? 1;
            let rs = 1;
            while (rs < (cell.rowspan ?? 1) && rows.has(r + rs)) rs += 1;
            if (cs > 1 || rs > 1) spans.set(`${r}:${c}`, { ...(cs > 1 ? { colspan: cs } : {}), ...(rs > 1 ? { rowspan: rs } : {}) });
            for (let dr = 0; dr < rs; dr += 1) {
                for (let dc = 0; dc < cs; dc += 1) {
                    if (dr || dc) covered.add(`${r + dr}:${c + dc}`);
                }
            }
        });
    });
    return { rows, covered, spans };
}

export function sheetToHtml(table: SheetTable, pick?: CellPick): string {
    const header = !table.styled;
    const layout = pick ? resolvePickedLayout(table, pick) : null;
    const covered = layout ? layout.covered : coveredCells(table);
    const rows = table.rows.flatMap((row, r) => {
        if (layout && !layout.rows.has(r)) return [];
        const cells = row.flatMap((cell, c) => {
            if (covered.has(`${r}:${c}`) || (pick && !pick.has(`${r}:${c}`))) return [];
            const spans = layout ? layout.spans.get(`${r}:${c}`) : cell;
            return [exportCell(header && r === 0 ? { ...cell, bold: true } : cell, spans)];
        });
        // A row covered entirely by an earlier rowspan must still occupy its row in Excel.
        return [`<tr>${cells.join('')}</tr>`];
    });
    return rows.length ? `<table style="border-collapse:collapse">${rows.join('')}</table>` : '';
}

function exportCell(cell: SheetCell, spans?: Pick<SheetCell, 'colspan' | 'rowspan'>): string {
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
    const layout = pick ? resolvePickedLayout(table, pick) : null;
    return table.rows.flatMap((row, r) => {
        if (layout && !layout.rows.has(r)) return [];
        const cells = row.flatMap((cell, c) => {
            if (!pick || pick.has(`${r}:${c}`)) return [tsvCell(cell.text)];
            return layout!.covered.has(`${r}:${c}`) ? [''] : [];
        });
        return cells.length ? [cells.join('\t')] : [];
    }).join('\n');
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

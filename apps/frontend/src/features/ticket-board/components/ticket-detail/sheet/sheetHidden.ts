import { cellDeclarations, type ClassStyles } from './sheetHtmlStyle';
import type { SheetCell } from './sheetTable';

/**
 * Rows and columns Excel hid (manually or by a filter) still travel in the clipboard HTML, marked
 * `display:none`, `height=0` / `height:0` (often with `mso-height-source:userset`) or, for
 * columns, `<col width=0 style='display:none'>`. They are not part of what the user saw, so they
 * are dropped before the table is shown or sent.
 */
const ZERO_SIZE = /^0(?:\.0+)?(?:pt|px|cm|in)?$/i;

function isHiddenBox(element: Element, classes: ClassStyles, sizeAttribute: 'height' | 'width'): boolean {
    const css = cellDeclarations(element, classes);
    if ((css.display ?? '').toLowerCase() === 'none' || (css.visibility ?? '').toLowerCase() === 'collapse') return true;
    const attribute = element.getAttribute(sizeAttribute);
    return (attribute !== null && ZERO_SIZE.test(attribute.trim())) || ZERO_SIZE.test((css[sizeAttribute] ?? '').trim());
}

export const isHiddenRow = (row: Element, classes: ClassStyles): boolean => isHiddenBox(row, classes, 'height');

export const isHiddenCell = (cell: Element, classes: ClassStyles): boolean =>
    (cellDeclarations(cell, classes).display ?? '').toLowerCase() === 'none';

/** Column indexes hidden through `<col>` (a `span` covers several columns). */
export function hiddenColumnsFromCols(table: Element, classes: ClassStyles): Set<number> {
    const hidden = new Set<number>();
    let index = 0;
    for (const col of Array.from(table.querySelectorAll('col')).filter(node => node.closest('table') === table)) {
        const span = Math.max(1, Math.min(1_000, Math.floor(Number(col.getAttribute('span'))) || 1));
        if (isHiddenBox(col, classes, 'width')) for (let i = 0; i < span; i += 1) hidden.add(index + i);
        index += span;
    }
    return hidden;
}

/**
 * Grid without the hidden rows / columns. A merge keeps its anchor and shrinks to the visible
 * rows / columns it still covers; a merge whose anchor is hidden disappears with it.
 */
export function dropHidden(grid: SheetCell[][], hiddenRows: Set<number>, hiddenColumns: Set<number>): SheetCell[][] {
    if (!hiddenRows.size && !hiddenColumns.size) return grid;
    const visibleBetween = (from: number, span: number, hidden: Set<number>) =>
        Array.from({ length: span }, (_, i) => from + i).filter(i => !hidden.has(i)).length;
    return grid.flatMap((row, r) => hiddenRows.has(r) ? [] : [row.flatMap((cell, c) => {
        if (hiddenColumns.has(c)) return [];
        if (!cell.colspan && !cell.rowspan) return [cell];
        const { colspan, rowspan, ...rest } = cell;
        const cs = visibleBetween(c, colspan ?? 1, hiddenColumns);
        const rs = visibleBetween(r, rowspan ?? 1, hiddenRows);
        return [{ ...rest, ...(cs > 1 ? { colspan: cs } : {}), ...(rs > 1 ? { rowspan: rs } : {}) }];
    })]);
}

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
export function hiddenColumnsFromCols(cols: Element[], classes: ClassStyles): Set<number> {
    const hidden = new Set<number>();
    let index = 0;
    for (const col of cols) {
        const span = Math.max(1, Math.min(1_000, Math.floor(Number(col.getAttribute('span'))) || 1));
        if (isHiddenBox(col, classes, 'width')) for (let i = 0; i < span; i += 1) hidden.add(index + i);
        index += span;
    }
    return hidden;
}

/**
 * Grid without the hidden rows / columns. A merge shrinks to the visible rows / columns it still
 * covers; if its anchor row or column is hidden while part of the merge remains visible, the
 * anchor moves to the top-leftmost visible cell of that merge.
 */
export function dropHidden(grid: SheetCell[][], hiddenRows: Set<number>, hiddenColumns: Set<number>): SheetCell[][] {
    if (!hiddenRows.size && !hiddenColumns.size) return grid;
    const visibleRange = (from: number, span: number, hidden: Set<number>) =>
        Array.from({ length: span }, (_, i) => from + i).filter(i => !hidden.has(i));
    const promoted = new Map<string, SheetCell>();
    grid.forEach((row, r) => row.forEach((cell, c) => {
        if (!hiddenRows.has(r) && !hiddenColumns.has(c)) return;
        if (!cell.colspan && !cell.rowspan) return;
        const vr = visibleRange(r, cell.rowspan ?? 1, hiddenRows);
        const vc = visibleRange(c, cell.colspan ?? 1, hiddenColumns);
        if (!vr.length || !vc.length) return;
        const rest = { ...cell };
        delete rest.colspan;
        delete rest.rowspan;
        promoted.set(`${vr[0]}:${vc[0]}`, {
            ...rest,
            ...(vc.length > 1 ? { colspan: vc.length } : {}),
            ...(vr.length > 1 ? { rowspan: vr.length } : {}),
        });
    }));
    return grid.flatMap((row, r) => hiddenRows.has(r) ? [] : [row.flatMap((cell, c) => {
        if (hiddenColumns.has(c)) return [];
        const replacement = promoted.get(`${r}:${c}`);
        if (replacement) return [replacement];
        if (!cell.colspan && !cell.rowspan) return [cell];
        const { colspan, rowspan, ...rest } = cell;
        const cs = visibleRange(c, colspan ?? 1, hiddenColumns).length;
        const rs = visibleRange(r, rowspan ?? 1, hiddenRows).length;
        return [{ ...rest, ...(cs > 1 ? { colspan: cs } : {}), ...(rs > 1 ? { rowspan: rs } : {}) }];
    })]);
}

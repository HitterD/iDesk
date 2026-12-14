/**
 * Spreadsheet-shaped table shared by the note document editor, the discussion composer
 * and chat bubbles. Cell text may contain "\n".
 *
 * Plain tables (typed GFM, TSV paste, older messages) use the first row as header row.
 * `styled` tables come from an Excel / Sheets HTML clipboard: every row is a data row and the
 * look comes from the cell format below. Format values are always validated (sheetFormat.ts),
 * never free CSS: colours are `#RRGGBB`, the rest are enums or bounded integers.
 */
export type SheetAlign = 'left' | 'center' | 'right';

export interface SheetCellFormat {
    bold?: boolean;
    italic?: boolean;
    /** Background colour, `#RRGGBB`. */
    fill?: string;
    /** Text colour, `#RRGGBB` (the original Excel value, also used when copying back). */
    color?: string;
    align?: SheetAlign;
    /**
     * Heavier Excel borders as space-separated `side-weight` tokens in top/right/bottom/left
     * order, e.g. `"top-medium bottom-thick"`. Thin lines look like the normal grid and are dropped.
     */
    border?: string;
}

export interface SheetCell extends SheetCellFormat {
    text: string;
    /** Merge anchor size, 1..MAX_SHEET_SPAN. Cells it covers stay in the grid as empty cells. */
    colspan?: number;
    rowspan?: number;
}

export interface SheetTable { rows: SheetCell[][]; styled?: boolean }

/**
 * One pasted table: a medium sheet (~200 rows × 7 columns with many colours) must fit. The server
 * checks the same numbers (apps/backend/src/shared/core/validators/sheet-format.validator.ts).
 */
export const MAX_SHEET_COLUMNS = 50;
export const MAX_SHEET_CELLS = 10_000;
export const MAX_SHEET_SPAN = 50;
/** Longest stored message / description that carries a table, GFM and format line included (server `SHEET_MESSAGE_MAX_LENGTH`). */
export const MAX_SHEET_MESSAGE_LENGTH = 50_000;

export const columnCount = (table: SheetTable): number => table.rows.reduce((max, row) => Math.max(max, row.length), 0);
export const bodyRowCount = (table: SheetTable): number => table.styled ? table.rows.length : Math.max(0, table.rows.length - 1);
export const isSheetTooLarge = (table: SheetTable, maxCells: number = MAX_SHEET_CELLS): boolean =>
    columnCount(table) > MAX_SHEET_COLUMNS || table.rows.length * columnCount(table) > maxCells;

/** Pads ragged rows and trims fully empty trailing rows (and trailing empty columns unless `preserveWidth`); returns null when nothing is left. */
export function normalizeSheet(rows: SheetCell[][], options?: { preserveWidth?: boolean; preserveHeight?: boolean }): SheetTable | null {
    const filled = (cell?: SheetCell) => Boolean(cell?.text.trim());
    if (!rows.some(row => row.some(filled))) return null;
    const kept = [...rows];
    if (!options?.preserveHeight) {
        while (kept.length && !kept[kept.length - 1].some(filled)) kept.pop();
    }
    let width = kept.reduce((max, row) => Math.max(max, row.length), 0);
    if (!options?.preserveWidth) {
        while (width > 0 && !kept.some(row => filled(row[width - 1]))) width -= 1;
    }
    if (!kept.length || width === 0) return null;
    const grid = kept.map(row => Array.from({ length: width }, (_, i) => row[i] ?? { text: '' }));
    return { rows: clampSpans(grid) };
}

/** Spans never reach past the grid (trimming may have cut rows or columns a merge covered). */
function clampSpans(rows: SheetCell[][]): SheetCell[][] {
    return rows.map((row, r) => row.map((cell, c) => {
        if (!cell.colspan && !cell.rowspan) return cell;
        const { colspan, rowspan, ...rest } = cell;
        const cs = Math.min(colspan ?? 1, row.length - c);
        const rs = Math.min(rowspan ?? 1, rows.length - r);
        return { ...rest, ...(cs > 1 ? { colspan: cs } : {}), ...(rs > 1 ? { rowspan: rs } : {}) };
    }));
}

/** "row:col" keys of the cells hidden under a merge anchor. */
export function coveredCells(table: SheetTable): Set<string> {
    const covered = new Set<string>();
    table.rows.forEach((row, r) => row.forEach((cell, c) => {
        if (covered.has(`${r}:${c}`)) return;
        for (let dr = 0; dr < (cell.rowspan ?? 1); dr += 1) {
            for (let dc = 0; dc < (cell.colspan ?? 1); dc += 1) {
                if (dr || dc) covered.add(`${r + dr}:${c + dc}`);
            }
        }
    }));
    return covered;
}

/** True when any cell carries a merge or explicit visual format. */
export function hasSheetFormat(table: SheetTable): boolean {
    return table.rows.some(row => row.some(cell => Boolean(cell.colspan || cell.rowspan || cell.bold || cell.italic || cell.fill
        || cell.color || cell.align || cell.border)));
}

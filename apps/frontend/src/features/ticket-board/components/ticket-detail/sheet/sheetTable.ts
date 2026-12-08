/**
 * Spreadsheet-shaped table shared by the note document editor, the discussion composer
 * and chat bubbles. The first row is the header row. Cell text may contain "\n".
 */
export interface SheetCell { text: string; bold?: boolean }
export interface SheetTable { rows: SheetCell[][] }

/** Keeps a pasted table well inside the note validator limits (10 000 nodes, 500 kB). */
export const MAX_SHEET_COLUMNS = 50;
export const MAX_SHEET_CELLS = 2_000;

export const columnCount = (table: SheetTable): number => table.rows.reduce((max, row) => Math.max(max, row.length), 0);
export const bodyRowCount = (table: SheetTable): number => Math.max(0, table.rows.length - 1);
export const isSheetTooLarge = (table: SheetTable): boolean =>
    columnCount(table) > MAX_SHEET_COLUMNS || table.rows.length * columnCount(table) > MAX_SHEET_CELLS;

/** Pads ragged rows and trims fully empty trailing rows (and trailing empty columns unless `preserveWidth`); returns null when nothing is left. */
export function normalizeSheet(rows: SheetCell[][], options?: { preserveWidth?: boolean }): SheetTable | null {
    const filled = (cell?: SheetCell) => Boolean(cell?.text.trim());
    const kept = [...rows];
    while (kept.length && !kept[kept.length - 1].some(filled)) kept.pop();
    let width = kept.reduce((max, row) => Math.max(max, row.length), 0);
    if (!options?.preserveWidth) {
        while (width > 0 && !kept.some(row => filled(row[width - 1]))) width -= 1;
    }
    if (!kept.length || width === 0) return null;
    return { rows: kept.map(row => Array.from({ length: width }, (_, i) => row[i] ?? { text: '' })) };
}

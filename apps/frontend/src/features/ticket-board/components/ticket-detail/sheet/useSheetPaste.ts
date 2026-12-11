import { useState, type ClipboardEvent } from 'react';
import { toast } from 'sonner';
import { readClipboardTable } from './sheetClipboard';
import { exceedsSheetStyleLimit, MAX_SHEET_STYLES } from './sheetFormat';
import { isSheetTooLarge, MAX_SHEET_CELLS, MAX_SHEET_COLUMNS, type SheetTable } from './sheetTable';

export const TABLE_TOO_LARGE_MESSAGE = `Tabel terlalu besar (maks. ${MAX_SHEET_COLUMNS} kolom / ${MAX_SHEET_CELLS} sel). Tempel sebagian saja.`;
/** Tables beyond the format-line cap still paste: the first MAX_SHEET_STYLES styles travel, the rest render plain. */
export const TABLE_TOO_MANY_STYLES_MESSAGE = `Tabel punya lebih dari ${MAX_SHEET_STYLES} kombinasi format.\nSel pertama yang memakai format ke-${MAX_SHEET_STYLES + 1} dan seterusnya tampil tanpa warna/garis. Pecah tabel jadi beberapa pesan bila semua format harus ikut.`;
const NO_TABLE_MESSAGE = 'Salin tabel dari Excel atau Google Sheets, lalu tempel di kotak pesan (Ctrl+V).';

/**
 * One pasted table for a text composer. `onPaste` claims the paste only when the clipboard
 * holds a table, so plain text and image paste keep working; the typed text is never touched.
 */
export function useSheetPaste(options?: { table?: SheetTable | null; onTableChange?: (table: SheetTable | null) => void }) {
    const [localTable, setLocalTable] = useState<SheetTable | null>(null);
    const table = options?.onTableChange ? (options.table ?? null) : localTable;
    const setTable = options?.onTableChange ?? setLocalTable;
    const accept = (next: SheetTable | null): boolean => {
        if (!next) return false;
        if (isSheetTooLarge(next)) toast.error(TABLE_TOO_LARGE_MESSAGE);
        else {
            setTable(next);
            if (exceedsSheetStyleLimit(next)) toast.warning(TABLE_TOO_MANY_STYLES_MESSAGE);
        }
        return true;
    };
    const onPaste = (event: ClipboardEvent): boolean => {
        if (Array.from(event.clipboardData.files).some(file => file.type.startsWith('image/'))) return false;
        if (!accept(readClipboardTable(event.clipboardData))) return false;
        event.preventDefault();
        return true;
    };
    /** Toolbar button: reads the clipboard directly where the browser allows it. */
    const pasteFromClipboard = async () => {
        try {
            const items = await navigator.clipboard.read();
            const data: Record<string, string> = {};
            for (const item of items) for (const type of item.types.filter(t => t === 'text/html' || t === 'text/plain')) {
                data[type] = await (await item.getType(type)).text();
            }
            if (!accept(readClipboardTable({ getData: type => data[type] ?? '' }, { allowSingleRowTsv: true }))) toast.info(NO_TABLE_MESSAGE);
        } catch {
            toast.info(NO_TABLE_MESSAGE);
        }
    };
    return { table, clear: () => setTable(null), onPaste, pasteFromClipboard };
}

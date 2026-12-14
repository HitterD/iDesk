import { useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react';
import { toast } from 'sonner';
import { readClipboardTable } from './sheetClipboard';
import { exceedsSheetStyleLimit, MAX_SHEET_STYLES } from './sheetFormat';
import { sheetToGfm } from './gfmTable';
import { isSheetTooLarge, MAX_SHEET_CELLS, MAX_SHEET_COLUMNS, MAX_SHEET_MESSAGE_LENGTH, type SheetTable } from './sheetTable';

const formatCount = (value: number) => value.toLocaleString('id-ID');
export const tableTooLargeMessage = (maxCells: number = MAX_SHEET_CELLS) =>
    `Tabel terlalu besar (maks. ${MAX_SHEET_COLUMNS} kolom / ${formatCount(maxCells)} sel). Tempel sebagian saja.`;
export const TABLE_TOO_LARGE_MESSAGE = tableTooLargeMessage();
export const TABLE_TOO_LONG_MESSAGE = `Tabel terlalu besar untuk satu pesan (maks. ${formatCount(MAX_SHEET_MESSAGE_LENGTH)} karakter termasuk format). Tempel sebagian atau lampirkan file Excel-nya.`;
/** Tables beyond the format-line cap still paste: the first MAX_SHEET_STYLES styles travel, the rest render plain. */
export const TABLE_TOO_MANY_STYLES_MESSAGE = `Tabel punya lebih dari ${MAX_SHEET_STYLES} kombinasi format.\nSel pertama yang memakai format ke-${MAX_SHEET_STYLES + 1} dan seterusnya tampil tanpa warna/garis. Pecah tabel jadi beberapa pesan bila semua format harus ikut.`;
export const TABLE_OVER_IMAGE_MESSAGE = 'Tabel ditempel dari Excel. Gambar yang ikut tersalin diabaikan.';
export const PASTE_AS_IMAGE_LABEL = 'Tempel sebagai gambar';
const NO_TABLE_MESSAGE = 'Salin tabel dari Excel atau Google Sheets, lalu tempel di kotak pesan (Ctrl+V).';

export interface SheetPasteOptions {
    table?: SheetTable | null;
    onTableChange?: (table: SheetTable | null) => void;
    /**
     * Attaches images the way a plain image paste would. When set, a clipboard holding a table AND
     * an image (Excel copies both) pastes the table and offers "Tempel sebagai gambar" instead.
     */
    onPasteImages?: (files: File[]) => void;
}

/** Images on the clipboard (Excel adds a picture of the copied range next to the HTML and TSV). */
export function clipboardImages(data: Pick<DataTransfer, 'files' | 'items'>): File[] {
    const fromItems = Array.from(data.items ?? []).filter(item => item.kind !== 'string' && item.type.startsWith('image/'))
        .map(item => item.getAsFile()).filter((file): file is File => file !== null);
    return fromItems.length ? fromItems : Array.from(data.files ?? []).filter(file => file.type.startsWith('image/'));
}

/** Toast after a table won over the picture Excel copied with it; the action swaps in the picture (charts). */
export function offerPasteAsImage(pasteImage: () => void) {
    toast.info(TABLE_OVER_IMAGE_MESSAGE, { action: { label: PASTE_AS_IMAGE_LABEL, onClick: pasteImage } });
}

/**
 * One pasted table for a text composer. `onPaste` claims the paste when the clipboard holds a
 * table, even if it also holds an image: the table wins, and the toast offers to paste the image
 * instead (charts). Plain text and image-only paste stay with the caller; typed text is never touched.
 */
export function useSheetPaste(options?: SheetPasteOptions) {
    const [localTable, setLocalTable] = useState<SheetTable | null>(null);
    const table = options?.onTableChange ? (options.table ?? null) : localTable;
    const setTable = options?.onTableChange ?? setLocalTable;
    // The toast action runs later: it must use the latest callbacks, not the ones from paste time.
    const latest = useRef({ setTable, onPasteImages: options?.onPasteImages });
    useLayoutEffect(() => { latest.current = { setTable, onPasteImages: options?.onPasteImages }; });

    /** Size checks at paste time, so the user learns about them before typing the rest of the message. */
    const fits = (next: SheetTable): boolean => {
        if (isSheetTooLarge(next)) { toast.error(TABLE_TOO_LARGE_MESSAGE); return false; }
        if (sheetToGfm(next).length > MAX_SHEET_MESSAGE_LENGTH) { toast.error(TABLE_TOO_LONG_MESSAGE); return false; }
        return true;
    };
    /** Claims a clipboard table (true), placing it only when it fits. */
    const accept = (next: SheetTable | null): boolean => {
        if (!next) return false;
        if (fits(next)) {
            setTable(next);
            if (exceedsSheetStyleLimit(next)) toast.warning(TABLE_TOO_MANY_STYLES_MESSAGE);
        }
        return true;
    };
    const onPaste = (event: ClipboardEvent): boolean => {
        const images = clipboardImages(event.clipboardData);
        // Without a way to attach images, an image paste stays the caller's (old behaviour).
        if (images.length && !options?.onPasteImages) return false;
        const before = table;
        if (!accept(readClipboardTable(event.clipboardData))) return false;
        event.preventDefault();
        // "Tempel sebagai gambar" puts back the table the box held before this paste, then attaches the picture.
        if (images.length) offerPasteAsImage(() => { latest.current.setTable(before); latest.current.onPasteImages?.(images); });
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

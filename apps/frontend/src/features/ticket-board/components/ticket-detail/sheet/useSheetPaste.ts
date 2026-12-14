import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react';
import { toast } from 'sonner';
import { readClipboardTable } from './sheetClipboard';
import { exceedsSheetStyleLimit, MAX_SHEET_STYLES } from './sheetFormat';
import { sheetToGfm } from './gfmTable';
import { offerPasteAsImage, type PasteAsImageOffer } from './pasteAsImage';
import { isSheetTooLarge, MAX_SHEET_CELLS, MAX_SHEET_COLUMNS, MAX_SHEET_MESSAGE_LENGTH, type SheetTable } from './sheetTable';

export { PASTE_AS_IMAGE_LABEL, TABLE_OVER_IMAGE_MESSAGE } from './pasteAsImage';

const formatCount = (value: number) => value.toLocaleString('id-ID');
export const tableTooLargeMessage = (maxCells: number = MAX_SHEET_CELLS) =>
    `Tabel terlalu besar (maks. ${MAX_SHEET_COLUMNS} kolom / ${formatCount(maxCells)} sel). Tempel sebagian saja.`;
export const TABLE_TOO_LARGE_MESSAGE = tableTooLargeMessage();
export const TABLE_TOO_LONG_MESSAGE = `Tabel terlalu besar untuk satu pesan (maks. ${formatCount(MAX_SHEET_MESSAGE_LENGTH)} karakter termasuk format). Tempel sebagian atau lampirkan file Excel-nya.`;
/** Tables beyond the format-line cap still paste: the first MAX_SHEET_STYLES styles travel, the rest render plain. */
export const TABLE_TOO_MANY_STYLES_MESSAGE = `Tabel punya lebih dari ${MAX_SHEET_STYLES} kombinasi format.\nSel pertama yang memakai format ke-${MAX_SHEET_STYLES + 1} dan seterusnya tampil tanpa warna/garis. Pecah tabel jadi beberapa pesan bila semua format harus ikut.`;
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

/** Content identity of a table: controlled tables are rebuilt from text on every render. */
const tableKey = (table: SheetTable | null): string => (table ? sheetToGfm(table) : '');

/**
 * One pasted table for a text composer. `onPaste` claims the paste when the clipboard holds a
 * table, even if it also holds an image: the table wins, and the toast offers to paste the image
 * instead (charts). That offer belongs to the one paste: once the table is replaced, cleared or
 * sent, it is withdrawn and never touches the composer. Plain text and image-only paste stay with
 * the caller; typed text is never touched.
 */
export function useSheetPaste(options?: SheetPasteOptions) {
    const [localTable, setLocalTable] = useState<SheetTable | null>(null);
    const table = options?.onTableChange ? (options.table ?? null) : localTable;
    const setTable = options?.onTableChange ?? setLocalTable;
    // The toast action runs later: it must see the latest callbacks and table, not the ones from paste time.
    const latest = useRef({ setTable, onPasteImages: options?.onPasteImages, table });
    const pasteSeq = useRef(0);
    const pending = useRef<{ token: number; offer: PasteAsImageOffer; key: string } | null>(null);
    useLayoutEffect(() => {
        latest.current = { setTable, onPasteImages: options?.onPasteImages, table };
        const current = pending.current;
        if (current && (!current.offer.open || tableKey(table) !== current.key)) { current.offer.withdraw(); pending.current = null; }
    });
    const withdrawOffer = () => { pending.current?.offer.withdraw(); pending.current = null; };
    useEffect(() => () => { pending.current?.offer.withdraw(); pending.current = null; }, []);

    /** Size checks at paste time, so the user learns about them before typing the rest of the message. */
    const fits = (next: SheetTable): boolean => {
        if (isSheetTooLarge(next)) { toast.error(TABLE_TOO_LARGE_MESSAGE); return false; }
        if (sheetToGfm(next).length > MAX_SHEET_MESSAGE_LENGTH) { toast.error(TABLE_TOO_LONG_MESSAGE); return false; }
        return true;
    };
    /** Places a clipboard table that fits; false when there was no table at all. */
    const place = (next: SheetTable | null): { claimed: boolean; placed: boolean } => {
        if (!next) return { claimed: false, placed: false };
        if (!fits(next)) return { claimed: true, placed: false };
        withdrawOffer();
        setTable(next);
        if (exceedsSheetStyleLimit(next)) toast.warning(TABLE_TOO_MANY_STYLES_MESSAGE);
        return { claimed: true, placed: true };
    };
    const offerImages = (images: File[], before: SheetTable | null, placed: SheetTable) => {
        const token = ++pasteSeq.current;
        const key = tableKey(placed);
        const stillCurrent = () => pending.current?.token === token && tableKey(latest.current.table) === key;
        const offer = offerPasteAsImage(stillCurrent, () => {
            pending.current = null;
            latest.current.setTable(before);
            latest.current.onPasteImages?.(images);
        });
        pending.current = { token, offer, key };
    };
    const onPaste = (event: ClipboardEvent): boolean => {
        const images = clipboardImages(event.clipboardData);
        // Without a way to attach images, an image paste stays the caller's (old behaviour).
        if (images.length && !options?.onPasteImages) return false;
        const before = table;
        const next = readClipboardTable(event.clipboardData);
        const { claimed, placed } = place(next);
        if (!claimed) return false;
        event.preventDefault();
        if (placed && images.length) offerImages(images, before, next!);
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
            if (!place(readClipboardTable({ getData: type => data[type] ?? '' }, { allowSingleRowTsv: true })).claimed) toast.info(NO_TABLE_MESSAGE);
        } catch {
            toast.info(NO_TABLE_MESSAGE);
        }
    };
    const clear = () => { withdrawOffer(); setTable(null); };
    return { table, clear, onPaste, pasteFromClipboard };
}

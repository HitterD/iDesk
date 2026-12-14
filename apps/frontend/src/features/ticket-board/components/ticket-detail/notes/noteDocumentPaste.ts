import type { Editor, JSONContent } from '@tiptap/react';
import type { Node as ProseNode } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import { toast } from 'sonner';
import { readClipboardTable } from '../sheet/sheetClipboard';
import { bodyRowCount, columnCount, isSheetTooLarge, MAX_SHEET_CELLS, type SheetTable } from '../sheet/sheetTable';
import { sheetToTiptap } from '../sheet/sheetTiptap';
import { clipboardImages, tableTooLargeMessage } from '../sheet/useSheetPaste';
import { offerPasteAsImage, type PasteAsImageOffer } from '../sheet/pasteAsImage';

/** Clipboard HTML copied from a ProseMirror editor: let TipTap paste its own slice natively. */
const INTERNAL_SLICE = 'data-pm-slice';
/** Shared 10 000-cell cap with chat and ticket descriptions. */
export const NOTE_DOCUMENT_MAX_CELLS = MAX_SHEET_CELLS;
/**
 * Saved document size the server accepts (`MAX_DOCUMENT_CHARS` / `MAX_DOCUMENT_NODES` in
 * apps/backend/src/modules/ticketing/notes/ticket-note-document.validation.ts), checked at paste
 * time. A full 10 000-cell coloured sheet is up to ~40 002 nodes / ~1.98M chars.
 */
export const NOTE_DOCUMENT_MAX_CHARS = 2_000_000;
export const NOTE_DOCUMENT_MAX_NODES = 50_000;
export const NOTE_DOCUMENT_TOO_LARGE_MESSAGE = 'Dokumen catatan jadi terlalu besar dengan tabel ini. Tempel sebagian atau lampirkan file Excel-nya.';

export interface NotePasteActions {
    upload: (file: File) => Promise<void>;
}

/**
 * Paste into the note document. An Excel / Sheets table wins over the picture Excel copies with it,
 * as in the chat composers; the toast offers "Tempel sebagai gambar", bound to this one paste: it
 * acts only while the document is exactly what the paste left, otherwise it is withdrawn.
 */
export function createNotePaste(getEditor: () => Editor | null, actions: () => NotePasteActions | null) {
    let pasteSeq = 0;
    let pending: { token: number; offer: PasteAsImageOffer; after: ProseNode; stop: () => void } | null = null;
    const withdraw = () => { pending?.stop(); pending?.offer.withdraw(); pending = null; };

    const insertTable = (editor: Editor, table: SheetTable): boolean => {
        if (isSheetTooLarge(table, NOTE_DOCUMENT_MAX_CELLS)) {
            toast.error(tableTooLargeMessage(NOTE_DOCUMENT_MAX_CELLS));
            return false;
        }
        const content = sheetToTiptap(table);
        const current = editor.getJSON();
        if (JSON.stringify(current).length + JSON.stringify(content).length > NOTE_DOCUMENT_MAX_CHARS
            || countNodes(current) + countNodes(content) > NOTE_DOCUMENT_MAX_NODES) {
            toast.error(NOTE_DOCUMENT_TOO_LARGE_MESSAGE);
            return false;
        }
        withdraw();
        editor.chain().focus().insertContentAt(tableInsertPosition(editor), content).run();
        toast.success(`Tabel ${columnCount(table)} kolom × ${bodyRowCount(table)} baris ditempel.`);
        return true;
    };

    const offerImages = (editor: Editor, before: ProseNode, beforeSelection: Record<string, unknown>, images: File[]) => {
        const token = ++pasteSeq;
        const after = editor.state.doc;
        const onTransaction = () => { if (editor.state.doc !== after) withdraw(); };
        editor.on('transaction', onTransaction);
        editor.on('destroy', withdraw);
        const offer = offerPasteAsImage(() => pending?.token === token && editor.state.doc === after, () => {
            withdraw();
            // Puts back the document and selection from before the table (one undoable step), then uploads the picture.
            editor.chain().focus().command(({ tr }) => {
                tr.replaceWith(0, tr.doc.content.size, before.content);
                try { tr.setSelection(Selection.fromJSON(tr.doc, beforeSelection)); } catch { /* keep ProseMirror fallback */ }
                return true;
            }).run();
            void (async () => {
                for (const image of images) await actions()?.upload(image);
            })();
        });
        pending = { token, offer, after, stop: () => { editor.off('transaction', onTransaction); editor.off('destroy', withdraw); } };
    };

    /** TipTap `handlePaste`: true when the paste was handled here. */
    return (event: ClipboardEvent): boolean => {
        const editor = getEditor();
        const data = event.clipboardData;
        if (!editor || !editor.isEditable || !data) return false;
        const html = typeof data.getData === 'function' ? data.getData('text/html') : '';
        if (html.includes(INTERNAL_SLICE)) return false;
        const images = clipboardImages(data);
        const table = readClipboardTable(data);
        if (table) {
            const before = editor.state.doc;
            const beforeSelection = editor.state.selection.toJSON();
            if (insertTable(editor, table) && images.length) offerImages(editor, before, beforeSelection, images);
            return true;
        }
        if (!images.length) return false;
        void actions()?.upload(images[0]);
        return true;
    };
}

const countNodes = (node: JSONContent): number => 1 + (node.content ?? []).reduce((sum, child) => sum + countNodes(child), 0);

/** Pasting a sheet inside a table cell would nest tables: place it right after the enclosing table instead. */
function tableInsertPosition(editor: Editor): number | { from: number; to: number } {
    const { $from, from, to } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type.name === 'table') return $from.after(depth);
    }
    return { from, to };
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor, type Editor, type JSONContent } from '@tiptap/react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { readClipboardTable } from '../sheet/sheetClipboard';
import { bodyRowCount, columnCount, isSheetTooLarge, type SheetTable } from '../sheet/sheetTable';
import { sheetToTiptap } from '../sheet/sheetTiptap';
import { copyNoteTables, noteClipboardText } from '../sheet/sheetTiptapClipboard';
import { tableTooLargeMessage } from '../sheet/useSheetPaste';
import { noteEditorExtensions } from './noteEditorExtensions';
import { EMPTY_NOTE_DOCUMENT } from './types';

/**
 * The note document keeps its own, smaller table cap: each cell is ~3 TipTap nodes and the server
 * refuses documents over 10 000 nodes (ticket-note-document.validation.ts).
 */
const NOTE_DOCUMENT_MAX_CELLS = 2_000;
/** Clipboard HTML copied from a ProseMirror editor: let TipTap paste its own slice natively. */
const INTERNAL_SLICE = 'data-pm-slice';

interface Options {
    ticketId: string;
    /** Saved document of an existing note; undefined while the note is a local draft or still loading. */
    saved: JSONContent | undefined;
    /** Server content version of `saved`; the editor reloads only when it changes. */
    savedVersion: number | undefined;
    readonly: boolean;
    getNoteId: () => string | null;
    /** Creates the note when needed (draft) and returns its API base. */
    ensureBase: () => Promise<string>;
    /** Called once the user starts editing an existing note (claims the edit lease). Resolves false when locked. */
    onStartEditing: (baseVersion?: number) => Promise<boolean>;
}

/** TipTap editor for the note document: dirty tracking, Excel/Sheets table paste and private image upload. */
export function useNoteDocument({ ticketId, saved, savedVersion, readonly, getNoteId, ensureBase, onStartEditing }: Options) {
    const [dirty, setDirty] = useState(false);
    const [locked, setLocked] = useState(false);
    const baseline = useRef<JSONContent>(saved ?? EMPTY_NOTE_DOCUMENT);
    const baseVersion = useRef<number | undefined>(savedVersion);
    const dirtyRef = useRef(false);
    const handlers = useRef<{ upload: (file: File) => Promise<void>; pasteTable: (table: SheetTable) => void; start: () => void } | null>(null);
    const extensions = useMemo(() => noteEditorExtensions(ticketId, getNoteId), [ticketId, getNoteId]);
    const editor = useEditor({
        extensions, content: saved ?? EMPTY_NOTE_DOCUMENT, editable: !readonly,
        editorProps: {
            attributes: { class: 'prose prose-sm dark:prose-invert max-w-none', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Isi dokumen catatan' },
            // Tables copy to Excel as TSV rows instead of one blank-line-separated column.
            clipboardTextSerializer: slice => noteClipboardText(slice),
            handleDOMEvents: { copy: copyNoteTables },
            handlePaste: (_view, event) => {
                const data = event.clipboardData;
                if (!data) return false;
                const image = Array.from(data.files).find(file => file.type.startsWith('image/'));
                if (image) { void handlers.current?.upload(image); return true; }
                if (data.getData('text/html').includes(INTERNAL_SLICE)) return false;
                const table = readClipboardTable(data);
                if (!table) return false;
                handlers.current?.pasteTable(table);
                return true;
            },
        },
        // The edit lease is claimed on the first real change, so merely reading never blocks colleagues.
        onUpdate: () => { if (!dirtyRef.current) { dirtyRef.current = true; setDirty(true); handlers.current?.start(); } },
    });

    const setEditable = useCallback((value: boolean) => editor?.setEditable(value, false), [editor]);
    useLayoutEffect(() => { handlers.current = {
        start: () => {
            if (readonly || !getNoteId()) return;
            void onStartEditing(baseVersion.current).then(ok => { if (!ok) { setLocked(true); setEditable(false); } });
        },
        pasteTable: table => {
            if (!editor) return;
            if (isSheetTooLarge(table, NOTE_DOCUMENT_MAX_CELLS)) { toast.error(tableTooLargeMessage(NOTE_DOCUMENT_MAX_CELLS)); return; }
            editor.chain().focus().insertContentAt(tableInsertPosition(editor), sheetToTiptap(table)).run();
            toast.success(`Tabel ${columnCount(table)} kolom × ${bodyRowCount(table)} baris ditempel.`);
        },
        upload: async file => {
            if (!editor || readonly) return;
            try {
                const base = await ensureBase();
                const form = new FormData(); form.append('file', file);
                const { data } = await api.post<{ id: string }>(`${base}/attachments`, form);
                editor.chain().focus().insertContent({ type: 'image', attrs: { attachmentId: data.id } }).run();
            } catch { toast.error('Gambar belum berhasil diunggah.'); }
        },
    }; });

    // Other members' saves arrive through polling (new contentVersion); never overwrite local unsaved work
    // and leave the caret alone when the content did not actually change.
    const savedRef = useRef(saved);
    const savedVersionRef = useRef(savedVersion);
    useLayoutEffect(() => { savedRef.current = saved; savedVersionRef.current = savedVersion; });
    useEffect(() => {
        const next = savedRef.current;
        if (!editor || !next || dirtyRef.current) return;
        baseline.current = next;
        baseVersion.current = savedVersionRef.current;
        if (JSON.stringify(editor.getJSON()) !== JSON.stringify(next)) replaceContent(editor, next, false);
    }, [editor, savedVersion]);
    useEffect(() => { setEditable(!readonly && !locked); }, [readonly, locked, setEditable]);

    const reset = useCallback((document: JSONContent) => {
        dirtyRef.current = false; setDirty(false);
        if (editor) replaceContent(editor, document, false);
    }, [editor]);
    return {
        editor: editor as Editor | null, dirty, locked,
        isEmpty: () => editor?.isEmpty ?? true,
        getJSON: () => editor?.getJSON() ?? EMPTY_NOTE_DOCUMENT,
        getBaseVersion: () => baseVersion.current,
        bindBaseVersion: (version: number) => {
            if (baseVersion.current === undefined) baseVersion.current = version;
        },
        upload: (file?: File) => { if (file) void handlers.current?.upload(file); },
        /** Shows an older version as an unsaved change, so restoring is an explicit save. */
        restore: (document: JSONContent) => { if (editor) replaceContent(editor, document, true); },
        discard: () => reset(baseline.current),
        markSaved: (snapshot?: JSONContent, nextVersion?: number) => {
            const savedDoc = snapshot ?? editor?.getJSON() ?? EMPTY_NOTE_DOCUMENT;
            baseline.current = savedDoc;
            if (nextVersion !== undefined) baseVersion.current = nextVersion;
            const current = editor?.getJSON() ?? EMPTY_NOTE_DOCUMENT;
            const stillDirty = JSON.stringify(current) !== JSON.stringify(savedDoc);
            dirtyRef.current = stillDirty;
            setDirty(stillDirty);
            if (stillDirty) handlers.current?.start();
        },
        unlock: () => { setLocked(false); handlers.current?.start(); },
    };
}

export type NoteDocument = ReturnType<typeof useNoteDocument>;

/** Pasting a sheet inside a table cell would nest tables: place it right after the enclosing table instead. */
function tableInsertPosition(editor: Editor): number | { from: number; to: number } {
    const { $from, from, to } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type.name === 'table') return $from.after(depth);
    }
    return { from, to };
}

/**
 * setContent leaves an AllSelection behind; a keystroke landing before the click selection is read
 * would then replace the whole document. Collapse the selection to the start instead.
 */
function replaceContent(editor: Editor, document: JSONContent, emitUpdate: boolean): void {
    editor.chain().setContent(document, { emitUpdate }).setTextSelection(0).run();
}

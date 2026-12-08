import { EditorContent } from '@tiptap/react';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NoteEditorToolbar } from './NoteEditorToolbar';
import type { NoteDocument } from './useNoteDocument';
import '../sheet/sheet.css';

interface Props { doc: NoteDocument; readonly: boolean; saving: boolean; error: string; onRetry: () => void }

/** Full-width document tab: toolbar, contextual table bar and the scrolling TipTap surface. */
export function NoteDocumentEditor({ doc, readonly, saving, error, onRetry }: Props) {
    return <section className="flex min-h-0 flex-1 flex-col" aria-label="Dokumen catatan">
        {!readonly && <NoteEditorToolbar editor={doc.editor} disabled={doc.locked || saving} dirty={doc.dirty} saving={saving} onImage={doc.upload} />}
        {readonly && <p className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Tiket sudah ditutup. Dokumen hanya dapat dibaca.</p>}
        {error && <div role="alert" className="flex flex-wrap items-center gap-2 border-b bg-destructive/5 px-4 py-2 text-xs text-destructive">
            <span className="min-w-0 flex-1">{error}</span>
            {doc.locked && <Button type="button" size="sm" variant="outline" className="h-7" onClick={onRetry}>Coba lagi</Button>}
        </div>}
        <div className="ws-doc-scroll note-doc"><EditorContent editor={doc.editor} className="h-full" /></div>
    </section>;
}

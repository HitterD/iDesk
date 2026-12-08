import { useRef, useState } from 'react';
import { LockKeyhole, Plus } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { useTicketNotes } from './useTicketNotes';
import { NoteWorkspace, type NoteWorkspaceHandle } from './NoteWorkspace';
import { NotesList } from './NotesList';
import { resolveInitialTab, type NoteExitTarget } from './noteWorkspaceState';
import type { NoteTab, TicketNoteSummary } from './types';
import './notes.css';

/**
 * ConfirmationDialog and the unsaved-changes dialog handle Esc themselves but are not Radix layers,
 * so Radix still reports the key to the sheet; while one is open the sheet ignores it. Radix popovers
 * and menus (members, history, sort, "...") are layers and already consume Esc before the sheet.
 */
const NESTED_OVERLAY = '[role="alertdialog"], [data-mention-picker]';

interface Props { ticketId: string; userId: string; open: boolean; onOpenChange: (open: boolean) => void; initialNoteId?: string }
type View = { kind: 'list' } | { kind: 'note'; id: string | null; tab: NoteTab };

export function NotesDrawer({ ticketId, userId, open, onOpenChange, initialNoteId }: Props) {
    const [search, setSearch] = useState('');
    const { notes, loading, error, refresh } = useTicketNotes(ticketId, userId, open, search);
    // A deep link (notification) usually points at a discussion update.
    const [view, setView] = useState<View>(initialNoteId ? { kind: 'note', id: initialNoteId, tab: 'chat' } : { kind: 'list' });
    const workspace = useRef<NoteWorkspaceHandle>(null);
    const exit = (target: NoteExitTarget) => {
        setView({ kind: 'list' });
        void refresh();
        if (target === 'close') onOpenChange(false);
    };
    /** Every way out (Esc, X, outside click) goes through the workspace so unsaved work is never lost. */
    const leave = (target: NoteExitTarget) => {
        if (view.kind === 'note' && workspace.current) workspace.current.requestExit(target);
        else if (target === 'close') onOpenChange(false);
    };
    const openNote = (note: TicketNoteSummary) => setView({ kind: 'note', id: note.id, tab: resolveInitialTab(note) });
    return <Sheet open={open} onOpenChange={next => { if (!next) leave('close'); }}>
        <SheetContent side="right" aria-describedby="notes-overlay-desc"
            className="w-full max-w-none gap-0 overflow-hidden bg-[hsl(var(--idesk-surface))] p-0 text-foreground sm:w-[min(92vw,1360px)] sm:max-w-none sm:rounded-l-[20px]"
            onEscapeKeyDown={event => {
                event.preventDefault();
                if (document.querySelector(NESTED_OVERLAY)) return;
                leave(view.kind === 'note' ? 'list' : 'close');
            }}>
            {view.kind === 'list'
                ? <>
                    <header className="nt-head">
                        <span className="nt-lock" aria-hidden="true"><LockKeyhole /></span>
                        <div className="min-w-0">
                            <SheetTitle className="text-[19px] font-bold tracking-tight">Catatan Internal</SheetTitle>
                            <SheetDescription id="notes-overlay-desc" className="mt-0.5 text-[12.5px]">Hanya anggota yang dipilih yang dapat melihat catatan ini.</SheetDescription>
                        </div>
                        <span className="flex-1" />
                        <Button type="button" onClick={() => setView({ kind: 'note', id: null, tab: 'doc' })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Buat catatan baru</Button>
                    </header>
                    <NotesList notes={notes} userId={userId} loading={loading} failed={Boolean(error)} search={search} onSearchChange={setSearch} onRetry={() => void refresh()} onOpen={openNote} />
                </>
                : <>
                    <SheetTitle className="sr-only">Catatan Internal</SheetTitle>
                    <SheetDescription id="notes-overlay-desc" className="sr-only">Hanya anggota yang dipilih yang dapat melihat catatan ini.</SheetDescription>
                    <NoteWorkspace key={view.id ?? 'draft'} ref={workspace} ticketId={ticketId} userId={userId}
                        noteId={view.id} initialTab={view.tab} onExit={exit} />
                </>}
        </SheetContent>
    </Sheet>;
}

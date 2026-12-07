import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useTicketNotes } from './useTicketNotes';
import { NotesDrawer } from './NotesDrawer';

/**
 * Catatan Internal (hanya ICT): prioritas setara Selesaikan, tidak pernah masuk menu "...".
 * Sempit: ikon + badge jumlah (label disembunyikan CSS). Ada catatan: aksen amber.
 */
export function TicketNotesAction({ ticketId, userId }: { ticketId: string; userId: string }) {
    const [params, setParams] = useSearchParams();
    const initialNoteId = params.get('noteId') ?? undefined;
    const [manualOpen, setOpen] = useState(false);
    const open = manualOpen || Boolean(initialNoteId);
    const { notes } = useTicketNotes(ticketId, userId);
    const unread = notes.some(note => note.hasUnread);
    const count = notes.length;
    return <>
        <Button
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
            className={cn('td-notes-btn gap-2', count > 0 && 'has-notes')}
            title="Catatan internal"
            aria-label={`Catatan Internal (${count})`}
            data-testid="notes-action"
        >
            <LockKeyhole className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="td-notes-label">Catatan Internal</span>
            <span className="td-notes-count tabular-nums" data-testid="notes-count">{count}</span>
            {unread && <span className="h-2 w-2 rounded-full bg-amber-600" aria-label="Ada diskusi belum dibaca" />}
        </Button>
        {open && <NotesDrawer ticketId={ticketId} userId={userId} open onOpenChange={value => {
            setOpen(value); if (!value && initialNoteId) { const next = new URLSearchParams(params); next.delete('noteId'); setParams(next, { replace: true }); }
        }} initialNoteId={initialNoteId} />}
    </>;
}

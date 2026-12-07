import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTicketNotes } from './useTicketNotes';
import { NotesDrawer } from './NotesDrawer';

interface TicketNotesActionProps {
    ticketId: string;
    userId: string;
    /** Optional controlled state so the header "..." menu can open the drawer too. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
}

export function TicketNotesAction({ ticketId, userId, open: controlledOpen, onOpenChange }: TicketNotesActionProps) {
    const [params, setParams] = useSearchParams();
    const initialNoteId = params.get('noteId') ?? undefined;
    const [innerOpen, setInnerOpen] = useState(false);
    const manualOpen = controlledOpen ?? innerOpen;
    const setOpen = (value: boolean) => { setInnerOpen(value); onOpenChange?.(value); };
    const open = manualOpen || Boolean(initialNoteId);
    const { notes } = useTicketNotes(ticketId, userId);
    const unread = notes.some(note => note.hasUnread);
    return <>
        <Button
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
            className="td-notes-btn td-act-wide gap-2"
            title={`Catatan Internal (${notes.length})`}
            aria-label={`Catatan Internal (${notes.length})`}
        >
            <LockKeyhole className="h-4 w-4 shrink-0" />
            <span><span className="td-notes-label">Catatan Internal </span>({notes.length})</span>
            {unread && <span className="h-2 w-2 rounded-full bg-amber-600" aria-label="Ada diskusi belum dibaca" />}
        </Button>
        {open && <NotesDrawer ticketId={ticketId} userId={userId} open onOpenChange={value => {
            setOpen(value); if (!value && initialNoteId) { const next = new URLSearchParams(params); next.delete('noteId'); setParams(next, { replace: true }); }
        }} initialNoteId={initialNoteId} />}
    </>;
}

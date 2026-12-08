import { AtSign, ChevronRight, FileText, Lock, Table2, Users } from 'lucide-react';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { cn } from '@/lib/utils';
import { formatNoteDate, noteDate, type NoteSort } from './noteListView';
import type { TicketNoteSummary } from './types';

const VISIBLE_AVATARS = 4;
const UNTITLED = 'Catatan tanpa judul';

interface CardProps { note: TicketNoteSummary; userId: string; sort: NoteSort; onOpen: (note: TicketNoteSummary) => void }

const authorName = (note: TicketNoteSummary, userId: string) =>
    note.createdById === userId ? 'Anda' : note.createdBy?.fullName ?? 'Anggota ICT';
const memberCount = (note: TicketNoteSummary) => note.memberCount ?? note.members?.length ?? 1;

function Flag({ note }: { note: TicketNoteSummary }) {
    if (note.hasMention) return <span className="nt-mention"><AtSign aria-hidden="true" />Anda disebut</span>;
    if (note.hasUnread) return <span className="nt-dot" role="img" aria-label="Ada pesan belum dibaca" />;
    return null;
}

function Access({ note }: { note: TicketNoteSummary }) {
    const count = memberCount(note);
    if (count <= 1) return <span className="nt-access is-private" title="Hanya Anda"><Lock aria-hidden="true" />Pribadi</span>;
    const names = (note.members ?? []).map(member => member.fullName).join(', ');
    return <span className="nt-access" title={names} aria-label={`${count} anggota`}><Users aria-hidden="true" />{count}</span>;
}

export function NoteGridCard({ note, userId, sort, onOpen }: CardProps) {
    return <button type="button" className="nt-card" onClick={() => onOpen(note)}>
        <div className={cn('nt-band', note.hasTable && 'has-table')}>
            <FileText aria-hidden="true" />
            {note.hasTable && <span className="nt-tag"><Table2 aria-hidden="true" />Tabel</span>}
            <span className="nt-flag"><Flag note={note} /></span>
        </div>
        <div className="nt-card-body">
            <b className={cn('nt-title', note.hasUnread && 'is-unread')}>{note.title || UNTITLED}</b>
            <p className="nt-snippet">{note.previewText || 'Belum ada isi.'}</p>
        </div>
        <div className="nt-foot">
            <UserAvatar user={note.createdBy ?? undefined} size="xs" className="h-5 w-5 flex-none rounded-full text-[9px]" />
            <span className="nt-by">{authorName(note, userId)}</span>
            <span className="nt-date">· {formatNoteDate(noteDate(note, sort))}</span>
            <Access note={note} />
        </div>
    </button>;
}

export function NoteListRow({ note, userId, sort, onOpen }: CardProps) {
    return <button type="button" className="nt-row" onClick={() => onOpen(note)}>
        <span className="nt-row-icon"><FileText aria-hidden="true" /></span>
        <span className="nt-row-main">
            <b className={cn('nt-title text-[13.5px]', note.hasUnread && 'is-unread')}>{note.title || UNTITLED}</b>
            <small>{note.previewText || 'Belum ada isi.'}</small>
        </span>
        <span className="flex items-center gap-2">
            {note.hasTable && <span className="nt-tag"><Table2 aria-hidden="true" />Tabel</span>}
            <Flag note={note} />
            <span className="flex -space-x-1.5" aria-hidden="true">{(note.members ?? []).slice(0, VISIBLE_AVATARS).map(member =>
                <UserAvatar key={member.id} user={member} size="xs" className="h-6 w-6 rounded-full text-[9px] ring-2 ring-[hsl(var(--idesk-surface))]" />)}</span>
        </span>
        <Access note={note} />
        <span className="nt-row-by">
            <UserAvatar user={note.createdBy ?? undefined} size="xs" className="h-5 w-5 flex-none rounded-full text-[9px]" />
            <span>{authorName(note, userId)}</span>
        </span>
        <span className="nt-row-date">{formatNoteDate(noteDate(note, sort))}</span>
        <ChevronRight className="nt-chev" aria-hidden="true" />
    </button>;
}

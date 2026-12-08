import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useSocket } from '@/lib/socket';
import { useAuth } from '@/stores/useAuth';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { notePath, type NoteTab, type NoteUser, type TicketNote } from './types';
import { NoteDocumentEditor } from './NoteDocumentEditor';
import { NoteDiscussion } from './NoteDiscussion';
import { NoteComposer } from './NoteComposer';
import { NoteMembers } from './NoteMembers';
import { NoteWorkspaceHeader } from './NoteWorkspaceHeader';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { useNoteDocument } from './useNoteDocument';
import { useNoteLease } from './useNoteLease';
import { useNotePersistence } from './useNotePersistence';
import { formatNoteDate } from './noteListView';
import { createEmptyDiscussionDraft, isDiscussionDraftDirty, isDraftDirty, type DiscussionDraft, type NoteExitTarget } from './noteWorkspaceState';

const TABS = [
    { value: 'doc', label: 'Dokumen', icon: FileText },
    { value: 'chat', label: 'Diskusi', icon: MessageSquareText },
] as const;
const DETAIL_POLL_MS = 10_000;

export interface NoteWorkspaceHandle { requestExit: (target: NoteExitTarget) => void }
interface Props {
    ticketId: string; userId: string;
    /** Null opens a local draft that is created on the server only when there is something to keep. */
    noteId: string | null; initialTab: NoteTab;
    onExit: (target: NoteExitTarget) => void;
}

export const NoteWorkspace = forwardRef<NoteWorkspaceHandle, Props>(function NoteWorkspace({ ticketId, userId, noteId: initialId, initialTab, onExit }, ref) {
    const me = useAuth(state => state.user);
    const queryClient = useQueryClient();
    const [noteId, setNoteId] = useState(initialId);
    const [tab, setTab] = useState<NoteTab>(initialTab);
    const [title, setTitle] = useState('');
    const [savedTitle, setSavedTitle] = useState('');
    const [pendingExit, setPendingExit] = useState<NoteExitTarget | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [discussionDraft, setDiscussionDraft] = useState<DiscussionDraft>(createEmptyDiscussionDraft);
    useNoteRoom(noteId);
    const query = useQuery({ queryKey: ['private-ticket-note', userId, ticketId, noteId], enabled: Boolean(noteId),
        queryFn: async () => (await api.get<TicketNote>(notePath(ticketId, noteId!))).data, refetchInterval: DETAIL_POLL_MS, retry: false, gcTime: 0 });
    const note = query.data;
    const readonly = ['CLOSED', 'CANCELLED'].includes(note?.ticketStatus ?? '');
    const idRef = useRef(noteId);
    useLayoutEffect(() => { idRef.current = noteId; }, [noteId]);
    const getNoteId = useCallback(() => idRef.current, []);
    const ensureRef = useRef<() => Promise<string>>(() => Promise.reject(new Error('not ready')));
    const lease = useNoteLease();
    const doc = useNoteDocument({ ticketId, saved: note?.document, savedVersion: note?.contentVersion, readonly, getNoteId,
        ensureBase: () => ensureRef.current(),
        onStartEditing: async baseVersion => Boolean(idRef.current && await lease.acquire(notePath(ticketId, idRef.current), baseVersion)) });
    const persist = useNotePersistence({ ticketId, userId, noteId, onCreated: setNoteId, title, savedTitle, setSavedTitle, doc, lease });
    useLayoutEffect(() => { ensureRef.current = () => persist.ensureNote(); });

    // Adopt the server title on load and when a colleague renames, unless the user is editing it.
    const [seenTitle, setSeenTitle] = useState<string | null>(null);
    if (note && note.title !== seenTitle) {
        setSeenTitle(note.title);
        if (title === savedTitle) { setTitle(note.title); setSavedTitle(note.title); }
    }

    const noteDirty = noteId ? doc.dirty || title.trim() !== savedTitle.trim() : isDraftDirty(title, doc.isEmpty());
    const discussionDirty = isDiscussionDraftDirty(discussionDraft);
    const dirty = noteDirty || discussionDirty;
    const requestExit = (target: NoteExitTarget) => { if (dirty && !readonly) setPendingExit(target); else onExit(target); };
    useImperativeHandle(ref, () => ({ requestExit }));

    const save = async () => { if (await persist.save()) toast.success('Catatan tersimpan.'); };
    const resolveExit = async (action: 'save' | 'discard') => {
        const target = pendingExit!;
        if (action === 'save') {
            if (!await persist.save()) return;
            if (discussionDirty) {
                setPendingExit(null);
                setTab('chat');
                toast.info('Catatan tersimpan. Draf diskusi belum dikirim.');
                return;
            }
        }
        if (action === 'discard') { doc.discard(); setTitle(savedTitle); setDiscussionDraft(createEmptyDiscussionDraft()); }
        setPendingExit(null); onExit(target);
    };
    const remove = async () => {
        setConfirmDelete(false);
        try { await persist.remove(); toast.success('Catatan dihapus.'); onExit('list'); } catch { toast.error('Catatan belum dihapus.'); }
    };

    if (query.error) return <p role="alert" className="p-5 text-sm">Catatan tidak tersedia atau akses Anda telah berubah. Kembali ke daftar catatan.</p>;
    const members: NoteUser[] = note?.members ?? (me ? [{ id: me.id, fullName: me.fullName, avatarUrl: me.avatarUrl }] : []);
    const createdById = note?.createdById ?? userId;
    const author = createdById === userId ? 'Anda' : members.find(member => member.id === createdById)?.fullName ?? 'Anggota ICT';
    return <div className="flex min-h-0 flex-1 flex-col">
        <NoteWorkspaceHeader title={title} onTitleChange={setTitle} readonly={readonly} dirty={noteDirty} saving={persist.saving}
            base={noteId ? notePath(ticketId, noteId) : null} canDelete={Boolean(noteId) && createdById === userId && !readonly}
            onBack={() => requestExit('list')} onSave={() => void save()} onDelete={() => setConfirmDelete(true)} onRestore={doc.restore}
            members={<NoteMembers ticketId={ticketId} userId={userId} readonly={readonly} members={members} createdById={createdById}
                onInvite={persist.invite} onRemove={noteId ? persist.removeMember : undefined} />} />
        <div className="ws-tabs">
            <SegmentedControl options={TABS} value={tab} onValueChange={setTab} aria-label="Bagian catatan" />
            {note && <span className="ws-meta">Dibuat {author} · diedit {formatNoteDate(note.updatedAt)}</span>}
        </div>
        {noteId && !note && initialId
            ? <p role="status" className="p-5 text-sm text-muted-foreground">Memuat catatan…</p>
            : tab === 'doc'
                ? <NoteDocumentEditor doc={doc} readonly={readonly} saving={persist.saving} error={lease.error}
                    onRetry={() => { lease.clearError(); doc.unlock(); }} />
                : note
                    ? <NoteDiscussion note={note} userId={userId} readonly={readonly} refresh={persist.refresh}
                        draft={discussionDraft} onDraftChange={setDiscussionDraft} />
                    : <DraftDiscussion userId={userId} members={members} ensureBase={persist.ensureNote}
                        draft={discussionDraft} onDraftChange={setDiscussionDraft}
                        onSent={async () => { await persist.refresh(); await queryClient.invalidateQueries({ queryKey: ['private-note-discussion', userId] }); }} />}
        <UnsavedChangesDialog open={Boolean(pendingExit)} title={title} saving={persist.saving}
            canSave={noteDirty} hasDiscussionDraft={discussionDirty}
            onSave={() => void resolveExit('save')} onDiscard={() => void resolveExit('discard')} onCancel={() => setPendingExit(null)} />
        <ConfirmationDialog isOpen={confirmDelete} variant="destructive" title="Hapus catatan?"
            description="Catatan, dokumen, dan diskusinya tidak bisa dibuka lagi oleh semua anggota."
            confirmText="Hapus" cancelText="Batal" onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)} />
    </div>;
});

/** Discussion tab of a not-yet-saved note: the first message creates the note. */
function DraftDiscussion({ userId, members, ensureBase, draft, onDraftChange, onSent }: {
    userId: string; members: NoteUser[]; ensureBase: () => Promise<string>;
    draft: DiscussionDraft; onDraftChange: Dispatch<SetStateAction<DiscussionDraft>>;
    onSent: () => Promise<unknown>;
}) {
    return <section className="flex min-h-0 flex-1 flex-col" aria-label="Diskusi ICT">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 text-center">
            <MessageSquareText className="mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">Belum ada diskusi</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">Pesan pertama akan menyimpan catatan ini.</p>
        </div>
        <NoteComposer base="" userId={userId} members={members} ensureBase={ensureBase}
            draft={draft} onDraftChange={onDraftChange}
            onSent={onSent} onError={message => toast.error(message)} />
    </section>;
}

function useNoteRoom(noteId: string | null) {
    const { socket } = useSocket();
    useEffect(() => {
        if (!socket || !noteId) return;
        const join = () => { socket.emit('join:ticket-note', noteId); };
        join();
        socket.on('connect', join);
        return () => { socket.off('connect', join); socket.emit('leave:ticket-note', noteId); };
    }, [socket, noteId]);
}

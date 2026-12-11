import { Fragment, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, MessageSquareText, Send, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { dateSeparatorLabel, formatMessageTime, isSameDay, GROUP_WINDOW_MS } from '../messageThread';
import { notePath, type NoteMessage, type NoteUser, type TicketNote } from './types';
import { highlightMentions } from '../MentionPicker';
import { MessageWithTables } from '../sheet/SheetTableView';
import { hasMessageTable } from '../sheet/gfmTable';
import { stripSheetFormat } from '../sheet/sheetFormat';
import { NoteComposer } from './NoteComposer';
import type { DiscussionDraft } from './noteWorkspaceState';

const POLL_MS = 5_000;

interface Props {
    note: TicketNote; userId: string; readonly: boolean; refresh: () => unknown;
    draft?: DiscussionDraft; onDraftChange?: Dispatch<SetStateAction<DiscussionDraft>>;
}

export function NoteDiscussion({ note, userId, readonly, refresh, draft, onDraftChange }: Props) {
    const queryClient = useQueryClient();
    const base = notePath(note.ticketId, note.id);
    const [error, setError] = useState('');
    const [sharing, setSharing] = useState<NoteMessage | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const query = useQuery({ queryKey: ['private-note-discussion', userId, note.id], gcTime: 0, retry: false,
        queryFn: async () => (await api.get<{ messages: NoteMessage[]; throughSequence: number }>(`${base}/messages`)).data,
        refetchInterval: POLL_MS });
    const messages = query.data?.messages ?? [];
    const refreshRef = useRef(refresh);
    useEffect(() => { refreshRef.current = refresh; }, [refresh]);
    useEffect(() => {
        const through = query.data?.throughSequence;
        if (typeof through !== 'number') return;
        if (through <= 0 && !note.hasUnread) return;
        const mark = () => {
            if (document.visibilityState !== 'visible') return;
            void api.post(`${base}/read`, { throughSequence: through })
                .then(() => {
                    refreshRef.current();
                    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
                })
                .catch(() => setError('Status baca belum diperbarui.'));
        };
        mark();
        document.addEventListener('visibilitychange', mark);
        return () => document.removeEventListener('visibilitychange', mark);
    }, [base, query.data?.throughSequence, note.hasUnread, queryClient]);
    useLayoutEffect(() => {
        const list = listRef.current;
        if (list) list.scrollTop = list.scrollHeight;
    }, [messages.length]);
    const solution = async (id: string | null) => {
        try { await api.put(`${base}/solution`, { messageId: id }); await refresh(); }
        catch { setError('Solusi belum diperbarui. Coba lagi.'); }
    };
    const share = async () => {
        if (!sharing) return;
        try { await api.post(`${base}/public-reply`, { messageId: sharing.id, clientRequestId: crypto.randomUUID() }); setSharing(null); }
        catch { setError('Balasan publik belum dikirim. Periksa hak akses lalu coba lagi.'); setSharing(null); }
    };
    const memberOf = (id: string) => note.members?.find(user => user.id === id);
    return <section className="flex min-h-0 flex-1 flex-col" aria-label="Diskusi ICT">
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-7" aria-live="polite">
            {query.error && <p role="alert" className="text-sm text-destructive">Diskusi tidak tersedia. Tutup catatan lalu coba lagi.</p>}
            {query.isLoading && <p role="status" className="py-10 text-center text-sm text-muted-foreground">Memuat diskusi…</p>}
            {!query.isLoading && !query.error && messages.length === 0 && <EmptyDiscussion readonly={readonly} />}
            {messages.map((message, index) => {
                const prev = messages[index - 1];
                const next = messages[index + 1];
                return <Fragment key={message.id}>
                    {(!prev || !isSameDay(prev.createdAt, message.createdAt)) && <div className="chat-day">{dateSeparatorLabel(message.createdAt)}</div>}
                    <NoteBubble base={base} message={message} author={memberOf(message.authorId)} isOwn={message.authorId === userId}
                        isGroupStart={!continues(prev, message)} isGroupEnd={!continues(message, next)}
                        isSolution={note.selectedSolutionMessageId === message.id} readonly={readonly}
                        onSolution={solution} onShare={setSharing} members={note.members ?? []} />
                </Fragment>;
            })}
        </div>
        {error && <p role="alert" className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-destructive">
            {error}<button type="button" aria-label="Tutup pesan" onClick={() => setError('')}><X className="h-3.5 w-3.5" /></button></p>}
        {readonly
            ? <p className="flex items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" />Tiket sudah ditutup. Diskusi hanya dapat dibaca.</p>
            : <NoteComposer base={base} userId={userId} members={note.members ?? []} draft={draft} onDraftChange={onDraftChange}
                onSent={async () => { await query.refetch(); await refresh(); }} onError={setError} />}
        <ConfirmationDialog isOpen={Boolean(sharing)} variant="warning" title="Kirim ke pemohon?"
            description={`Teks ini akan terlihat oleh pemohon sebagai balasan publik. Gambar privat tidak ikut.\n\n"${stripSheetFormat(sharing?.content ?? '')}"`}
            confirmText="Kirim balasan publik" cancelText="Batal" onConfirm={() => void share()} onCancel={() => setSharing(null)} />
    </section>;
}

function continues(a?: NoteMessage, b?: NoteMessage): boolean {
    if (!a || !b || a.authorId !== b.authorId || !isSameDay(a.createdAt, b.createdAt)) return false;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() <= GROUP_WINDOW_MS;
}

function EmptyDiscussion({ readonly }: { readonly: boolean }) {
    return <div className="flex flex-col items-center py-12 text-center">
        <MessageSquareText className="mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium">Belum ada diskusi</p>
        {!readonly && <p className="mt-1 max-w-xs text-xs text-muted-foreground">Mulai diskusi dengan anggota. Ketik @ untuk menyebut seseorang.</p>}
    </div>;
}

interface BubbleProps {
    base: string; message: NoteMessage; author?: NoteUser; members: NoteUser[]; isOwn: boolean;
    isGroupStart: boolean; isGroupEnd: boolean; isSolution: boolean; readonly: boolean;
    onSolution: (id: string | null) => void; onShare: (message: NoteMessage) => void;
}

function NoteBubble({ base, message, author, members, isOwn, isGroupStart, isGroupEnd, isSolution, readonly, onSolution, onShare }: BubbleProps) {
    const hasTable = hasMessageTable(message.content);
    return <div data-direction={isOwn ? 'out' : 'in'} className={cn('chat-msg relative', isOwn && 'is-out', hasTable && 'has-table', isGroupStart ? 'mt-3.5' : 'mt-1')}>
        <div className="chat-msg-av">{isGroupStart && !isOwn && <UserAvatar user={author} size="xs" className="h-7 w-7 rounded-full text-[10.5px]" />}</div>
        <div className="chat-msg-col">
            {isGroupStart && !isOwn && <div className="chat-who"><b>{author?.fullName ?? 'Anggota ICT'}</b></div>}
            <div className="chat-bubble-wrap">
                {!readonly && !isSolution && <div className="chat-tools z-10 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100" role="toolbar" aria-label="Aksi pesan">
                    <button type="button" aria-label="Jadikan solusi" title="Jadikan solusi" onClick={() => onSolution(message.id)}>
                        <CheckCircle2 aria-hidden="true" /></button>
                </div>}
                <div className={cn('chat-bubble', isOwn ? 'chat-bubble-out' : 'chat-bubble-in', isSolution && 'ring-2 ring-emerald-500/70')}>
                    {isSolution && <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Solusi dipakai</p>}
                    {message.content && <MessageWithTables content={message.content} renderText={(text, key) =>
                        <p key={key} className="sheet-text whitespace-pre-wrap">{noteMentions(text, members, message.mentionedUserIds)}</p>} />}
                    {message.attachmentIds.map(id => <PrivateNoteImage key={id} base={base} id={id} />)}
                </div>
            </div>
            {(isGroupEnd || isSolution) && <div className={cn('mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground', isOwn && 'justify-end')}>
                <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
                {!readonly && isSolution && <button type="button" className="font-medium hover:text-foreground hover:underline" onClick={() => onSolution(null)}>Cabut solusi</button>}
                {!readonly && isSolution && <button type="button" className="inline-flex items-center gap-1 font-medium text-primary hover:underline" onClick={() => onShare(message)}>
                    <Send className="h-3 w-3" aria-hidden="true" />Kirim ke pemohon</button>}
            </div>}
        </div>
    </div>;
}

function noteMentions(text: string, members: NoteUser[], mentioned: string[]) {
    return highlightMentions(text, members.filter(user => mentioned.includes(user.id)), (name, key) => <b key={key} className="font-semibold">{name}</b>);
}

function PrivateNoteImage({ base, id }: { base: string; id: string }) {
    const [src, setSrc] = useState('');
    const [failed, setFailed] = useState(false);
    useEffect(() => { let url = ''; let active = true;
        void api.get(`${base}/attachments/${id}`, { responseType: 'blob' }).then(response => {
            if (active) { url = URL.createObjectURL(response.data); setSrc(url); }
        }).catch(() => setFailed(true));
        return () => { active = false; if (url) URL.revokeObjectURL(url); };
    }, [base, id]);
    if (failed) return <span className="mt-1 block text-xs opacity-80">Gambar tidak tersedia</span>;
    return src ? <img src={src} alt="Gambar diskusi privat" className="mt-1.5 max-h-60 max-w-full rounded-lg object-contain" />
        : <span className="mt-1.5 block h-24 w-36 animate-pulse rounded-lg bg-black/10" aria-label="Memuat gambar" />;
}

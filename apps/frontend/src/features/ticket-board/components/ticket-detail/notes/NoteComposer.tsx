import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { ArrowUp, AtSign, ImagePlus, LockKeyhole, Table2, X } from 'lucide-react';
import api from '@/lib/api';
import { MentionPicker, useMentionQuery } from '../MentionPicker';
import { SheetTablePreview } from '../sheet/SheetTablePreview';
import { clipboardImages, useSheetPaste } from '../sheet/useSheetPaste';
import { MAX_SHEET_MESSAGE_LENGTH } from '../sheet/sheetTable';
import { composeTableMessage } from '../sheet/gfmTable';
import { clearSentDiscussionDraft, createEmptyDiscussionDraft, discussionPayloadKey, getFileToken, isConfirmedNoteMessage, type DiscussionDraft } from './noteWorkspaceState';
import type { NoteMessage, NoteUser } from './types';

const MAX_FILES = 5;
/** Typed text in the box; with a pasted table the whole message may reach the server limit. */
const MAX_TYPED_LENGTH = 10_000;
const MAX_MESSAGE_LENGTH = MAX_SHEET_MESSAGE_LENGTH;
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';

interface Props {
    base: string; userId: string; members: NoteUser[];
    /** Ensures the note exists on the server (a draft is created on first send) and returns its API base. */
    ensureBase?: () => Promise<string>;
    draft?: DiscussionDraft;
    onDraftChange?: Dispatch<SetStateAction<DiscussionDraft>>;
    onSent: () => Promise<unknown>; onError: (message: string) => void;
}

export function NoteComposer({ base, userId, members, ensureBase, draft, onDraftChange, onSent, onError }: Props) {
    const [localDraft, setLocalDraft] = useState<DiscussionDraft>(createEmptyDiscussionDraft);
    const currentDraft = draft ?? localDraft;
    const updateDraft = onDraftChange ?? setLocalDraft;
    const { content, files, mentions, table } = currentDraft;
    const sending = Boolean(currentDraft.sending);
    const sendingRef = useRef(false);
    const [caret, setCaret] = useState(0);
    const attachImages = (pasted: File[]) => updateDraft(d => ({ ...d, files: [...d.files, ...pasted].slice(0, MAX_FILES) }));
    const sheet = useSheetPaste({ table, onTableChange: next => updateDraft(d => ({ ...d, table: next })), onPasteImages: attachImages });
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const fallbackRequestId = useRef(crypto.randomUUID());
    const candidates = members.filter(user => user.id !== userId);
    const mention = useMentionQuery(content, caret, candidates);
    const pick = (user: NoteUser) => {
        const next = mention.replace(user.fullName);
        setCaret(next.caret);
        updateDraft(d => ({ ...d, content: next.value, mentions: d.mentions.includes(user.id) ? d.mentions : [...d.mentions, user.id] }));
        requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(next.caret, next.caret); });
    };
    const startMention = () => {
        const prefix = content && !/\s$/.test(content) ? ' @' : '@';
        const next = content + prefix;
        updateDraft(d => ({ ...d, content: next })); setCaret(next.length);
        requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(next.length, next.length); });
    };
    const body = composeTableMessage(content, sheet.table);
    const canSend = !sending && (body.length > 0 || files.length > 0);
    const send = async () => {
        if (!canSend || sendingRef.current) return;
        if (body.length > MAX_MESSAGE_LENGTH) { onError(`Pesan maksimal ${MAX_MESSAGE_LENGTH.toLocaleString('id-ID')} karakter. Pecah tabel besar menjadi beberapa pesan.`); return; }
        sendingRef.current = true;
        const sentContent = content;
        const sentFiles = files;
        const sentTable = sheet.table;
        const kept = mentions.filter(id => sentContent.includes(`@${members.find(user => user.id === id)?.fullName}`));
        const sendKey = discussionPayloadKey({ content: sentContent, files: sentFiles, mentions: kept, table: sentTable });
        const reuseRequestId = !currentDraft.requestPayloadKey || currentDraft.requestPayloadKey === sendKey;
        const requestId = reuseRequestId ? (currentDraft.requestId ?? fallbackRequestId.current) : crypto.randomUUID();
        updateDraft(d => ({ ...d, sending: true, requestId, requestPayloadKey: sendKey }));
        try {
            const target = ensureBase ? await ensureBase() : base;
            const uploadedCache = { ...(currentDraft.uploadedIds ?? {}) };
            const attachmentIds: string[] = [];
            for (const file of sentFiles) {
                const cacheKey = `${target}::${getFileToken(file)}`;
                let attachmentId = uploadedCache[cacheKey];
                if (!attachmentId) {
                    const form = new FormData();
                    form.append('file', file);
                    attachmentId = (await api.post<{ id: string }>(`${target}/attachments`, form)).data.id;
                    uploadedCache[cacheKey] = attachmentId;
                    updateDraft(d => ({ ...d, uploadedIds: { ...(d.uploadedIds ?? {}), [cacheKey]: attachmentId } }));
                }
                attachmentIds.push(attachmentId);
            }
            const { data: savedMessage } = await api.post<Partial<NoteMessage> | undefined>(`${target}/messages`,
                { content: body, mentionedUserIds: kept, attachmentIds, clientRequestId: requestId });
            fallbackRequestId.current = crypto.randomUUID();
            const confirmedPayload = isConfirmedNoteMessage(savedMessage, { content: body, mentionedUserIds: kept, attachmentIds });
            if (confirmedPayload && inputRef.current?.value === sentContent) setCaret(0);
            updateDraft(d => confirmedPayload
                ? clearSentDiscussionDraft(d, { content: sentContent, files: sentFiles, table: sentTable })
                : { ...d, sending: false, requestId: crypto.randomUUID(), requestPayloadKey: undefined });
            if (!confirmedPayload) onError('Pesan sebelumnya sudah tersimpan. Draft terbaru Anda masih siap dikirim.');
            await onSent();
        } catch {
            updateDraft(d => ({ ...d, sending: false }));
            onError('Pesan belum terkirim. Coba lagi; pesan tidak akan digandakan.');
        } finally {
            sendingRef.current = false;
        }
    };
    return <div className="chat-composer relative border-t" onKeyDown={e => {
        if (e.key === 'Escape' && mention.active) mention.handleKey(e, candidates, pick);
    }}>
        {mention.active && <MentionPicker query={mention.query} users={candidates} onPick={pick} onDismiss={mention.dismiss} highlight={mention.index} onHighlight={mention.setIndex} />}
        {sheet.table && <SheetTablePreview table={sheet.table} onRemove={sheet.clear} />}
        {files.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Gambar dipilih">{files.map((file, i) => <li key={getFileToken(file)}
            className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">{file.name}
            <button type="button" aria-label={`Hapus ${file.name}`} onClick={() => updateDraft(d => ({ ...d, files: d.files.filter((_, j) => j !== i) }))}><X className="h-3 w-3" /></button></li>)}</ul>}
        <div className="chat-compose-row">
            <div className="chat-composer-box">
                <button type="button" className="chat-compose-tool" aria-label="Lampirkan gambar" title="Lampirkan gambar" onClick={() => fileRef.current?.click()}>
                    <ImagePlus aria-hidden="true" /></button>
                <input ref={fileRef} type="file" multiple accept={IMAGE_ACCEPT} className="hidden" aria-label="Gambar diskusi"
                    onChange={e => {
                        const added = Array.from(e.target.files ?? []);
                        updateDraft(d => ({ ...d, files: [...d.files, ...added].slice(0, MAX_FILES) }));
                        e.target.value = '';
                    }} />
                <TextareaAutosize ref={inputRef} minRows={1} maxRows={6} value={content} maxLength={MAX_TYPED_LENGTH} spellCheck={false}
                    aria-label="Tulis pesan diskusi" className="max-h-[140px]"
                    placeholder={sheet.table ? 'Tambahkan pengantar (opsional)… ketik @ untuk menyebut' : 'Tulis pesan… @ untuk menyebut · Ctrl+V tempel gambar atau tabel Excel'}
                    onChange={e => {
                        const next = e.target.value;
                        const nextCaret = e.target.selectionStart ?? next.length;
                        updateDraft(d => ({ ...d, content: next }));
                        setCaret(nextCaret);
                    }}
                    onSelect={e => setCaret(e.currentTarget.selectionStart ?? content.length)}
                    onPaste={e => {
                        // An Excel table wins over the picture Excel copies with it (the toast offers the picture).
                        if (sheet.onPaste(e)) return;
                        const pasted = clipboardImages(e.clipboardData);
                        if (pasted.length) { e.preventDefault(); attachImages(pasted); }
                    }}
                    onKeyDown={e => {
                        if (mention.active && mention.handleKey(e, candidates, pick)) return;
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
                    }} />
                <button type="button" className="chat-compose-tool" aria-label="Tempel tabel dari Excel/Sheets" title="Tempel tabel dari Excel/Sheets"
                    onClick={() => void sheet.pasteFromClipboard()}><Table2 aria-hidden="true" /></button>
                {candidates.length > 0 && <button type="button" className="chat-compose-tool" aria-label="Sebut anggota" title="Sebut anggota" onClick={startMention}>
                    <AtSign aria-hidden="true" /></button>}
            </div>
            <button type="button" className="chat-send" aria-label="Kirim pesan" aria-busy={sending} disabled={!canSend} onClick={() => void send()}>
                <ArrowUp aria-hidden="true" /></button>
        </div>
        <p className="nt-discussion-note"><LockKeyhole aria-hidden="true" />Hanya terlihat oleh {members.length} anggota catatan. Pemohon tidak melihat pesan ini.</p>
    </div>;
}

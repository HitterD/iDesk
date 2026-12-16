import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useEscapeLayer } from '@/lib/escapeLayers';
import { ArrowUp, Check, Eye, Globe, Loader2, Lock, Paperclip, Pencil, Plus, Reply, Smile, SmilePlus, Sparkles, Upload, X } from 'lucide-react';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/segmented-control';
import { toast } from 'sonner';
import TextareaAutosize from 'react-textarea-autosize';
import { CannedResponsePicker, SlashCommandAutocomplete, applyPlaceholders, SavedReply, TicketVariables } from '@/components/ui/CannedResponses';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EmojiPicker } from '@/components/ui/emoji/EmojiPicker';
import { isSingleEmoji } from '@/components/ui/emoji/emojiText';
import {
    ATTACHMENT_ACCEPT,
    ATTACHMENT_TOTAL_ERROR,
    MAX_ATTACHMENTS_PER_TICKET,
    fitsAttachmentTotal,
    validateAttachmentFile,
} from '@/lib/file-validation';
import { AttachmentTray } from './AttachmentTray';
import { ATTACHMENT_QUOTE, buildQuotedContent, toDisplayName } from './messageThread';
import { MentionPicker } from './MentionPicker';
import { useComposerMentions } from './useComposerMentions';
import { SheetTablePreview } from './sheet/SheetTablePreview';
import { SheetPasteTip, useSheetPasteTip } from './sheet/SheetPasteTip';
import { clipboardImages, useSheetPaste } from './sheet/useSheetPaste';
import { MAX_SHEET_MESSAGE_LENGTH } from './sheet/sheetTable';
import { composeTableMessage } from './sheet/gfmTable';

export interface ReplyTarget {
    id: string;
    senderName: string;
    content: string;
}

interface ChatComposerProps {
    userId?: string;
    inputRef: React.RefObject<HTMLTextAreaElement | null>;
    isStaff: boolean;
    canAddInternalNote: boolean;
    showCannedResponses: boolean;
    ticketVariables: TicketVariables;
    replyTo: ReplyTarget | null;
    onCancelReply: () => void;
    /** Rejects when the message was not sent; the draft is kept for a retry. */
    onSend: (
        content: string,
        files: FileList | null,
        isInternal: boolean,
        onUploadProgress: (percent: number) => void,
        mentionedUserIds?: string[],
    ) => Promise<void>;
    /** Enables the @mention picker for this ticket. */
    ticketId?: string;
    onSendSticker: (sticker: string) => void;
    onTypingStart?: () => void;
    onTypingStop?: () => void;
    /** Shown to ICT on an open IT support ticket: propose a hardware request for the requester to confirm. */
    /**
     * Editing one of the viewer's messages: the box holds its text and Send saves it instead.
     * `maxLength` is what is left of the message limit once a reply's quote is put back in front.
     */
    editing?: { id: string; body: string; maxLength: number } | null;
    onCancelEdit?: () => void;
    /** Rejects when the edit was not saved; the draft and the edit mode are kept. */
    onSaveEdit?: (body: string) => Promise<void>;
}

export const MAX_MESSAGE_LENGTH = 5000;
/** Typed text plus a pasted table, quote included (server reply limit, ticket-messaging.service.ts). */
const MAX_SENT_LENGTH = MAX_SHEET_MESSAGE_LENGTH;
/** Counter turns amber / red at these fractions of the limit (same thresholds as before the redesign). */
const COUNTER_WARN_RATIO = 0.7;
const COUNTER_OVER_RATIO = 0.9;
const TYPING_IDLE_MS = 2000;
const SLASH_PATTERN = /(^|\s)\/([a-zA-Z0-9_-]*)$/;

export const STICKERS = [
    '👍', '👎', '✅', '❌', '🔄', '⚠️', '🎉', '🙏',
    '🤔', '💡', '🔧', '💻', '📋', '🚀', '⏳', '🛑',
    '✔️', '📞', '🔍', '📌', '🔒', '🔓', '💬', '🏷️',
    '👆', '👇', '👈', '👉',
];

type PlusMenu = 'closed' | 'menu' | 'stickers';

const createFileList = (files: File[]): FileList => {
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    return dt.files;
};

type ComposeMode = 'public' | 'internal';
const MODE_OPTIONS: readonly SegmentedOption<ComposeMode>[] = [
    { value: 'public', label: 'Public Reply', icon: Globe },
    { value: 'internal', label: 'Internal Note', icon: Lock },
];

const PlusMenuPanel: React.FC<{
    view: PlusMenu;
    canAttach: boolean;
    fileCount: number;
    onAttach: () => void;
    onShowStickers: () => void;
    onSticker: (sticker: string) => void;
    onClose: () => void;
}> = ({ view, canAttach, fileCount, onAttach, onShowStickers, onSticker, onClose }) => {
    if (view === 'stickers') {
        return (
            <div className="td-menu td-sticker-menu" role="dialog" aria-label="Sticker">
                <div className="td-pop-title flex items-center justify-between">
                    <span>Sticker</span>
                    <button type="button" onClick={onClose} aria-label="Tutup" className="chat-ctx-x h-6 w-6"><X aria-hidden="true" /></button>
                </div>
                <div className="td-grid-pop max-h-[220px] overflow-y-auto" style={{ '--cols': 7 } as React.CSSProperties}>
                    {STICKERS.map(sticker => (
                        <button key={sticker} type="button" aria-label={`Sticker ${sticker}`} title={sticker}
                            onClick={() => { onSticker(sticker); onClose(); }}>
                            {sticker}
                        </button>
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div className="td-menu" role="menu" aria-label="Lampirkan & sticker">
            <p className="td-pop-title">Lampirkan &amp; sticker</p>
            <button type="button" role="menuitem" className="td-menu-item" onClick={onAttach} disabled={!canAttach}>
                <Paperclip aria-hidden="true" />
                <span>Lampirkan file<small>{fileCount}/{MAX_ATTACHMENTS_PER_TICKET} · juga bisa seret atau tempel</small></span>
            </button>
            <button type="button" role="menuitem" className="td-menu-item" onClick={onShowStickers}>
                <Smile aria-hidden="true" />
                <span>Sticker</span>
            </button>
        </div>
    );
};

export const ChatComposer: React.FC<ChatComposerProps> = ({
    userId,
    inputRef,
    isStaff,
    canAddInternalNote,
    showCannedResponses,
    ticketVariables,
    replyTo,
    onCancelReply,
    onSend,
    onSendSticker,
    onTypingStart,
    onTypingStop,
    editing = null,
    onCancelEdit,
    onSaveEdit,
    ticketId,
}) => {
    const mentions = useComposerMentions(inputRef, ticketId);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dropZoneRef = useRef<HTMLDivElement>(null);
    const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [isInternal, setIsInternal] = useState(false);
    const sheet = useSheetPaste({ onPasteImages: files => attachPastedImages(files) });
    const pasteTip = useSheetPasteTip(userId);
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    /** Upload percentage while a message is being sent, null when idle. */
    const [sendProgress, setSendProgress] = useState<number | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [messageLength, setMessageLength] = useState(0);
    const [plusMenu, setPlusMenu] = useState<PlusMenu>('closed');
    const [isEmojiOpen, setIsEmojiOpen] = useState(false);
    /** The draft is one emoji on its own: it will be sent as a sticker (hint under the box). */
    const [isStickerDraft, setIsStickerDraft] = useState(false);
    const plusMenuRef = useRef<HTMLDivElement>(null);
    useEscapeLayer(plusMenu !== 'closed', () => setPlusMenu('closed'), plusMenuRef);
    const isEmpty = messageLength === 0 && selectedFiles.length === 0 && !replyTo && !editing && !sheet.table;
    /**
     * Esc ladder, one step per press: cancel edit / quote, then leave a box that still holds a draft
     * (draft kept). An empty box does nothing here, so Esc reaches the page and goes back to the list.
     */
    const handleEscape = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        const step = editing ? onCancelEdit : replyTo ? onCancelReply : null;
        if (step) step();
        else if (isEmpty) return;
        else e.currentTarget.blur();
        e.preventDefault();
        e.stopPropagation();
    };
    const [slashQuery, setSlashQuery] = useState('');
    const [isSlashOpen, setIsSlashOpen] = useState(false);

    const isSending = sendProgress !== null;
    const canAttach = !isSending && selectedFiles.length < MAX_ATTACHMENTS_PER_TICKET;
    const placeholderText = isInternal
        ? 'Tulis catatan internal untuk staf…'
        : isStaff
            ? 'Balas ke pemohon…'
            : 'Balas ke IT Support…';

    // Close the plus menu on outside click
    useEffect(() => {
        if (plusMenu === 'closed') return;
        const handler = (e: MouseEvent) => {
            if (!(e.target as Element).closest('[data-plus-menu]')) setPlusMenu('closed');
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [plusMenu]);

    const setInputValue = (value: string) => {
        const input = inputRef.current;
        if (!input) return;
        input.value = value;
        setMessageLength(value.length);
        setIsStickerDraft(isSingleEmoji(value));
    };

    /** Puts text where the caret is (or over the selection) and keeps typing from there. */
    const insertAtCursor = (text: string) => {
        const input = inputRef.current;
        if (!input) {
            setInputValue(text);
            return;
        }
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        setInputValue(`${input.value.slice(0, start)}${text}${input.value.slice(end)}`);
        requestAnimationFrame(() => {
            input.focus();
            const caret = start + text.length;
            input.setSelectionRange(caret, caret);
        });
    };

    // Entering edit mode stashes any unsent draft + files and restores them when leaving edit mode.
    const editingId = editing?.id;
    const draftStashRef = useRef<{ text: string; files: typeof selectedFiles } | null>(null);
    const wasEditingRef = useRef(false);
    const lastTypingSentRef = useRef(0);
    useEffect(() => {
        const input = inputRef.current;
        if (!input) return;
        const isEditing = Boolean(editingId);
        if (isEditing && !wasEditingRef.current) {
            draftStashRef.current = { text: input.value, files: selectedFiles };
        }
        wasEditingRef.current = isEditing;

        if (editing) {
            input.value = editing.body;
            setMessageLength(input.value.length);
            setSelectedFiles([]);
            // Next frame: the ⋯ menu that started the edit is still closing and would take the focus back.
            const frame = requestAnimationFrame(() => {
                input.focus();
                input.setSelectionRange(input.value.length, input.value.length);
            });
            return () => cancelAnimationFrame(frame);
        }

        const stash = draftStashRef.current;
        draftStashRef.current = null;
        input.value = stash?.text ?? '';
        setMessageLength(input.value.length);
        if (stash?.files?.length) {
            setSelectedFiles(stash.files);
        }
        return undefined;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when another message is picked or edit exits
    }, [editingId]);

    const handleSaveEdit = async () => {
        const body = inputRef.current?.value.trim() || '';
        if (!body || !onSaveEdit) return;
        setSendProgress(0);
        try {
            await onSaveEdit(body);
        } catch {
            // The error toast came from the API layer; keep the draft and the edit mode for a retry.
        } finally {
            setSendProgress(null);
        }
    };

    const handleSendMessage = async () => {
        if (isSending) return;
        if (editing) {
            await handleSaveEdit();
            return;
        }
        const typed = inputRef.current?.value.trim() || '';
        const rawContent = composeTableMessage(typed, sheet.table);
        if (!rawContent && selectedFiles.length === 0) return;

        const content = replyTo && rawContent
            ? buildQuotedContent(replyTo.senderName, replyTo.content || ATTACHMENT_QUOTE, rawContent)
            : rawContent;
        if (content.length > MAX_SENT_LENGTH) {
            toast.error(`Pesan dengan tabel maksimal ${MAX_SENT_LENGTH.toLocaleString('id-ID')} karakter. Pecah tabel menjadi beberapa pesan.`);
            return;
        }
        const fileList = selectedFiles.length > 0 ? createFileList(selectedFiles) : null;

        setSendProgress(0);
        try {
            const mentionedUserIds = mentions.idsIn(typed);
            await onSend(content, fileList, isInternal, setSendProgress, mentionedUserIds.length ? mentionedUserIds : undefined);
            mentions.reset();
            setInputValue('');
            setSelectedFiles([]);
            sheet.clear();
            onCancelReply();
            onTypingStop?.();
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            if (isInternal) toast.success('Catatan internal ditambahkan');
        } catch {
            // The error toast was already shown by the page; keep the draft so the user can retry.
            return;
        } finally {
            setSendProgress(null);
        }
    };

    const checkSlashCommand = () => {
        const input = inputRef.current;
        if (!input) return;
        const cursor = input.selectionStart || input.value.length;
        const match = input.value.slice(0, cursor).match(SLASH_PATTERN);
        setIsSlashOpen(Boolean(match));
        if (match) setSlashQuery('/' + match[2]);
    };

    const handleInputChange = () => {
        mentions.track();
        const now = Date.now();
        if (now - lastTypingSentRef.current >= 1200) {
            lastTypingSentRef.current = now;
            onTypingStart?.();
        }
        setMessageLength(inputRef.current?.value.length || 0);
        setIsStickerDraft(isSingleEmoji(inputRef.current?.value));
        checkSlashCommand();
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
            lastTypingSentRef.current = 0;
            onTypingStop?.();
        }, TYPING_IDLE_MS);
    };

    useEffect(() => () => {
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        if (lastTypingSentRef.current > 0) {
            lastTypingSentRef.current = 0;
            onTypingStop?.();
        }
    }, [onTypingStop]);

    const handleSelectSlashReply = (reply: SavedReply) => {
        const input = inputRef.current;
        if (!input) return;
        const cursor = input.selectionStart || input.value.length;
        const expanded = applyPlaceholders(reply.content, ticketVariables);
        const before = input.value.slice(0, cursor).replace(SLASH_PATTERN, `$1${expanded}`);
        setInputValue(before + input.value.slice(cursor));
        setIsSlashOpen(false);
        setTimeout(() => {
            input.focus();
            input.setSelectionRange(before.length, before.length);
        }, 0);
    };

    /** Queues files that pass the type/size checks, up to the per-message limit; returns how many were queued. */
    const addFiles = (incoming: File[]): number => {
        if (isSending || incoming.length === 0) return 0;
        const accepted = incoming.filter(file => {
            const result = validateAttachmentFile(file);
            if (!result.valid) toast.error(`${file.name}: ${result.error}`);
            return result.valid;
        });
        const room = Math.max(MAX_ATTACHMENTS_PER_TICKET - selectedFiles.length, 0);
        if (accepted.length > room) toast.error(`Maksimal ${MAX_ATTACHMENTS_PER_TICKET} file per pesan`);
        const toAdd = accepted.slice(0, room);
        if (toAdd.length > 0 && !fitsAttachmentTotal([...selectedFiles, ...toAdd])) {
            toast.error(ATTACHMENT_TOTAL_ERROR);
            return 0;
        }
        if (toAdd.length > 0) setSelectedFiles(prev => [...prev, ...toAdd]);
        return toAdd.length;
    };

    function attachPastedImages(files: File[]) {
        const added = addFiles(files);
        if (added > 0) toast.success(`${added} screenshot ditempel`);
    }

    /**
     * Excel / Sheets table (HTML or TSV) first: it becomes a sheet above the box even when Excel also
     * put a picture of the range on the clipboard (the toast offers that picture instead). Only a
     * clipboard without a table attaches its images as screenshots.
     */
    const handlePaste = (e: React.ClipboardEvent) => {
        if (!editing && sheet.onPaste(e)) return;
        const files = clipboardImages(e.clipboardData);
        if (files.length === 0) return;
        e.preventDefault();
        attachPastedImages(files);
    };

    const handleFileSelect = (files: FileList | null) => {
        if (files) addFiles(Array.from(files));
        // Reset so picking the same file again (after removing it) still fires onChange.
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const stop = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); };
    const handleDragEnter = useCallback((e: React.DragEvent) => { stop(e); setIsDragging(true); }, []);
    const handleDragLeave = useCallback((e: React.DragEvent) => {
        stop(e);
        if (!dropZoneRef.current?.contains(e.relatedTarget as Node)) setIsDragging(false);
    }, []);
    const handleDrop = (e: React.DragEvent) => {
        stop(e);
        setIsDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
    };

    const hasContent = messageLength > 0 && Boolean(inputRef.current?.value.trim());
    const canSend = !isSending && (hasContent || (!editing && (selectedFiles.length > 0 || Boolean(sheet.table))));
    const sendLabel = isSending
        ? (editing ? 'Menyimpan…' : 'Mengirim…')
        : editing ? 'Simpan perubahan' : isInternal ? 'Kirim catatan internal' : 'Kirim';

    return (
        <div
            ref={dropZoneRef}
            className={cn('chat-composer relative z-20 safe-area-pb', isInternal && 'is-internal')}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={stop}
            onDrop={handleDrop}
        >
            {isDragging && (
                <div className="absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/55 bg-primary/10 backdrop-blur-xs">
                    <div className="text-center">
                        <Upload className="mx-auto mb-2 h-7 w-7 text-primary" />
                        <p className="text-sm font-semibold text-primary">Lepaskan file untuk dilampirkan</p>
                        <p className="text-xs text-primary/70">Gambar, video, PDF, Office, TXT/CSV, ZIP/RAR/7Z · maks. {MAX_ATTACHMENTS_PER_TICKET} file, 25MB/file, video 50MB</p>
                    </div>
                </div>
            )}

            {canAddInternalNote && (
                <div className="chat-compose-top">
                    <SegmentedControl
                        options={MODE_OPTIONS}
                        value={isInternal ? 'internal' : 'public'}
                        onValueChange={(mode) => setIsInternal(mode === 'internal')}
                        aria-label="Jenis balasan"
                        className="td-compose-seg"
                    />
                    <span className="chat-compose-note">
                        {isInternal
                            ? <><Lock aria-hidden="true" /><span>Hanya terlihat oleh staf IT</span></>
                            : <><Eye aria-hidden="true" /><span>Terlihat oleh pemohon</span></>}
                    </span>
                </div>
            )}

            {editing && (
                <div className="chat-compose-ctx is-editing">
                    <Pencil aria-hidden="true" />
                    <span className="chat-ctx-t"><b>Mengedit pesan</b></span>
                    <button type="button" onClick={onCancelEdit} className="chat-ctx-x" aria-label="Batalkan edit" title="Batalkan (Esc)">
                        <X aria-hidden="true" />
                    </button>
                </div>
            )}

            {replyTo && !editing && (
                <div className="chat-compose-ctx">
                    <Reply aria-hidden="true" />
                    <span className="chat-ctx-t">
                        <b>Membalas {toDisplayName(replyTo.senderName)}</b> · {replyTo.content || ATTACHMENT_QUOTE}
                    </span>
                    <button type="button" onClick={onCancelReply} className="chat-ctx-x" aria-label="Batalkan balasan" title="Batalkan (Esc)">
                        <X aria-hidden="true" />
                    </button>
                </div>
            )}

            {!editing && sheet.table && <SheetTablePreview table={sheet.table} onRemove={sheet.clear} />}
            {!editing && pasteTip.visible && <SheetPasteTip onDismiss={pasteTip.dismiss} />}

            <AttachmentTray files={selectedFiles} onRemove={i => setSelectedFiles(prev => prev.filter((_, idx) => idx !== i))} progress={sendProgress} />

            <div className="chat-compose-row">
                {mentions.active && !editing && (
                    <MentionPicker
                        query={mentions.query}
                        users={mentions.candidates}
                        highlight={mentions.index}
                        onHighlight={mentions.setIndex}
                        onPick={mentions.pick}
                        label="Sebut orang"
                    />
                )}
                {showCannedResponses && (
                    <SlashCommandAutocomplete
                        query={slashQuery}
                        isOpen={isSlashOpen}
                        onClose={() => setIsSlashOpen(false)}
                        onSelect={handleSelectSlashReply}
                        variables={ticketVariables}
                    />
                )}

                <div className="chat-composer-box">
                    <div ref={plusMenuRef} className={cn('relative flex-none', editing && 'hidden')} data-plus-menu>
                        <button
                            type="button"
                            onClick={() => setPlusMenu(prev => (prev === 'closed' ? 'menu' : 'closed'))}
                            aria-label="Lampiran & sticker"
                            title="Lampirkan & sticker"
                            aria-expanded={plusMenu !== 'closed'}
                            aria-haspopup="menu"
                            className="chat-compose-tool"
                        >
                            <Plus aria-hidden="true" />
                        </button>
                        {plusMenu !== 'closed' && (
                            <PlusMenuPanel
                                view={plusMenu}
                                canAttach={canAttach}
                                fileCount={selectedFiles.length}
                                onAttach={() => { setPlusMenu('closed'); fileInputRef.current?.click(); }}
                                onShowStickers={() => setPlusMenu('stickers')}
                                onSticker={onSendSticker}
                                onClose={() => setPlusMenu('closed')}
                            />
                        )}
                        <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            accept={ATTACHMENT_ACCEPT}
                            className="hidden"
                            onChange={e => handleFileSelect(e.target.files)}
                        />
                    </div>
                    <TextareaAutosize
                        ref={inputRef}
                        minRows={1}
                        maxRows={6}
                        placeholder={placeholderText}
                        aria-label={placeholderText}
                        maxLength={editing ? editing.maxLength : MAX_MESSAGE_LENGTH}
                        className="max-h-[140px]"
                        onChange={handleInputChange}
                        onPaste={handlePaste}
                        onKeyUp={mentions.track}
                        onClick={mentions.track}
                        onKeyDown={async e => {
                            // An open @ picker takes arrows / Enter / Tab / Escape before sending or cancelling does.
                            if (!editing && mentions.handleKey(e)) return;
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                                e.preventDefault();
                                await handleSendMessage();
                            }
                            if (e.key === 'Escape') handleEscape(e);
                        }}
                        data-esc-passthrough={isEmpty ? '' : undefined}
                    />
                    {showCannedResponses && (
                        <CannedResponsePicker
                            compact
                            className="chat-compose-tool"
                            variables={ticketVariables}
                            onSelect={insertAtCursor}
                        />
                    )}
                    {!editing && (
                        <Popover open={isEmojiOpen} onOpenChange={setIsEmojiOpen}>
                            <PopoverTrigger asChild>
                                <button type="button" className="chat-compose-tool" aria-label="Pilih emoji" title="Emoji">
                                    <SmilePlus aria-hidden="true" />
                                </button>
                            </PopoverTrigger>
                            <PopoverContent side="top" align="end" sideOffset={10} collisionPadding={12}
                                className="w-auto rounded-2xl border p-1.5 shadow-xl"
                                onCloseAutoFocus={(event) => event.preventDefault()}>
                                <EmojiPicker onPick={insertAtCursor} onClose={() => setIsEmojiOpen(false)} />
                            </PopoverContent>
                        </Popover>
                    )}
                </div>

                <button
                    type="button"
                    onClick={handleSendMessage}
                    disabled={!canSend}
                    aria-busy={isSending || undefined}
                    aria-label={sendLabel}
                    title={`${sendLabel} (Enter) · Shift+Enter untuk baris baru`}
                    className="chat-send"
                >
                    {isSending ? <Loader2 className="idesk-spin" aria-hidden="true" /> : editing ? <Check aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
                </button>
            </div>

            <div className={cn('chat-compose-foot', messageLength === 0 && 'is-idle')}>
                {isStickerDraft && !replyTo && !editing && selectedFiles.length === 0 && (
                    <span className="chat-compose-sticker" role="status">
                        <Sparkles aria-hidden="true" />Satu emoji dikirim sebagai <b>stiker</b>
                    </span>
                )}
                {/* Hidden on touch devices (CSS), where these shortcuts do not apply. */}
                <span className="chat-compose-hint">
                    <kbd>Enter</kbd> kirim · <kbd>Shift+Enter</kbd> baris baru · <kbd>Ctrl+V</kbd> tempel gambar atau tabel Excel
                </span>
                {messageLength > 0 && (
                    <span className={cn(
                        'chat-compose-count',
                        messageLength > MAX_MESSAGE_LENGTH * COUNTER_OVER_RATIO ? 'is-over'
                            : messageLength > MAX_MESSAGE_LENGTH * COUNTER_WARN_RATIO && 'is-warn',
                    )}>
                        {messageLength.toLocaleString()}/{MAX_MESSAGE_LENGTH.toLocaleString()}
                    </span>
                )}
            </div>
        </div>
    );
};

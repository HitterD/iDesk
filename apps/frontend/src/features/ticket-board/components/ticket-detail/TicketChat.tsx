import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { Lock, FileText, ChevronsDown } from 'lucide-react';
import { toast } from 'sonner';
import { TicketDetail } from './types';
import { CLOSED_TICKET_NOTICE } from './constants';
import { MessageAttachments } from './MessageAttachments';
import { SystemMessageEvent } from './SystemMessageEvent';
import { legacyActivityEvent } from './legacyActivity';
import { MessageBubble } from './MessageBubble';
import { useMessageActions } from './useMessageActions';
import { usePinActions } from './usePinActions';
import { toReactionChips, useReactionActions } from './useReactionActions';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { ActivityEvent, linkedTicketMove } from './ActivityEvent';
import { ChatComposer, MAX_MESSAGE_LENGTH, ReplyTarget } from './ChatComposer';
import { ForwardMessageDialog, type ForwardSource } from './ForwardMessageDialog';
import { forwardableText } from './forwardMessage';
import { isSingleEmoji } from '@/components/ui/emoji/emojiText';
import {
    continuesGroup,
    dateSeparatorLabel,
    findQuotedMessageId,
    isSameDay,
    parseQuote,
    quotableText,
    readTick,
    isPendingMessage,
    buildQuotedContent,
    canDeleteMessage,
    canEditMessage,
    canPinMessage,
    PHOTO_ONLY_PATTERN,
    toDisplayName,
} from './messageThread';
import { useAuth } from '@/stores/useAuth';
import { cn } from '@/lib/utils';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { formatDateTimeID } from '@/lib/utils/dateFormat';
import { PDFPreviewModal, usePDFPreview } from '@/features/reports/components/PDFPreviewModal';
import { isToastHandledByApi } from '@/features/client/components/resolution/resolutionApi';
import { TicketHardwareMessage } from '../ticket-hardware';
import { TicketEFormMessage } from '../ticket-eform';
import { IctNoteCard } from '../request-flow/IctNoteCard';
import { hasMessageTable } from './sheet/gfmTable';
import { MessageWithTables } from './sheet/SheetTableView';
import { stripSheetFormat } from './sheet/sheetFormat';

interface TicketChatProps {
    ticket: TicketDetail;
    isConnected: boolean;
    /** Rejects when the message was not sent; the draft is kept for a retry. */
    onSendMessage: (
        content: string,
        files?: FileList | null,
        isInternal?: boolean,
        onUploadProgress?: (percent: number) => void,
        /** The message this reply answers (its quote is already in `content`). */
        replyToId?: string,
        /** People picked with @ in the composer. */
        mentionedUserIds?: string[],
    ) => Promise<void>;
    onImageClick: (url: string) => void;
    typingUsers?: { [key: string]: string };
    onTypingStart?: () => void;
    onTypingStop?: () => void;
    showCannedResponses?: boolean;
    /** Optional status bar placed inside the scroll stream on short viewports (< 800 px). */
    topSlot?: React.ReactNode;
    /** Zero-height floating status/action entry rendered when `topSlot` scrolls out of view. */
    floatingSlot?: React.ReactNode;
    /** Server-filtered E-Form ICT note (`eform.ictNote`), rendered as a dedicated card under the access-given event. */
    ictNote?: string;
    /** Fires when scroll crosses the compact-header threshold (scrollTop > 24). */
    onScrollCompactChange?: (compact: boolean) => void;
}

type ChatMessage = NonNullable<TicketDetail['messages']>[number];

const HIGHLIGHT_MS = 1600;
/** Within this distance of the bottom the reader counts as following the conversation. */
const NEAR_BOTTOM_PX = 120;
/** The opening report message is written in the same transaction as the ticket, so within seconds of it. */
const GENESIS_WINDOW_MS = 60_000;

const isResolutionStatement = (m: ChatMessage | undefined) => {
    const content = m?.content?.trimStart();
    if (!content) return false;
    return (
        content.startsWith('✅ Tiket Dinyatakan Selesai') ||
        Boolean(m?.isSystemMessage && (content.includes('Tiket Dinyatakan Selesai') || content.includes('Tiket Diselesaikan (Resolved)')))
    );
};

/** A chat bubble, as opposed to a system card or the resolution statement. */
const isChatBubble = (m: ChatMessage | undefined) =>
    Boolean(m && !m.isSystemMessage && !isResolutionStatement(m));

/** One emoji on its own, with no files: drawn as an animated sticker instead of a bubble. */
const isStickerMessage = (message: ChatMessage) => isSingleEmoji(message.content) && (message.attachments?.length ?? 0) === 0;

/** Opens the forward dialog for a message with text; internal notes and file-only messages are not forwarded. */
const forwardSourceOf = (message: ChatMessage, open: (source: ForwardSource) => void): (() => void) | undefined => {
    const text = forwardableText(message.content);
    if (message.isInternal || message.isDeleted || !text.trim() || PHOTO_ONLY_PATTERN.test(text.trim())) return undefined;
    return () => open({
        text,
        senderName: toDisplayName(message.sender?.fullName) || 'Pengguna',
        hasAttachments: (message.attachments?.length ?? 0) > 0,
    });
};

const showFallbackErrorToast = (err: unknown, fallback: string) => {
    if (!isToastHandledByApi(err)) toast.error(fallback);
};

/** Whether a message is drawn in the stream: the opening report is hidden, internal notes only for the handling team. */
const isShownInStream = (m: ChatMessage, genesisMessageId: string | null, canSeeInternal: boolean) =>
    m.id !== genesisMessageId && !(isChatBubble(m) && m.isInternal && !canSeeInternal);

const DateSeparator: React.FC<{ date: string }> = ({ date }) => (
    <div className="chat-day">{dateSeparatorLabel(date)}</div>
);

/**
 * Announcement for the newest incoming bubble. Messages present on mount and the viewer's own
 * sends are not announced; a keyed node per message lets repeat senders be read again.
 */
const useNewMessageAnnouncement = (latest: ChatMessage | undefined, isOwn: (m: ChatMessage) => boolean) => {
    const lastSeenId = useRef(latest?.id);
    const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null);
    useEffect(() => {
        if (!latest || latest.id === lastSeenId.current) return;
        lastSeenId.current = latest.id;
        if (isOwn(latest)) return;
        setAnnouncement({ id: latest.id, text: `Pesan baru dari ${toDisplayName(latest.sender?.fullName) || 'IT Support'}` });
    }, [latest, isOwn]);
    return announcement;
};

/** What the page can ask of the chat: the pin bar lives in the page header, the messages here. */
export interface TicketChatHandle {
    jumpToMessage: (messageId: string) => void;
    /** Starts a reply to this message in the composer (the media viewer's "Balas"). */
    replyToMessage: (messageId: string) => void;
    jumpToRootIssue: () => void;
    jumpToStatusBar: () => void;
    focusInput: () => void;
}

export const TicketChat = React.forwardRef<TicketChatHandle, TicketChatProps>(function TicketChat({
    ticket,
    isConnected: _isConnected,
    onSendMessage,
    onImageClick,
    typingUsers = {},
    onTypingStart,
    onTypingStop,
    showCannedResponses,
    topSlot,
    floatingSlot,
    ictNote,
    onScrollCompactChange,
}, handleRef) {
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const streamRef = useRef<HTMLDivElement>(null);
    const topSlotRef = useRef<HTMLDivElement>(null);
    const rootIssueRef = useRef<HTMLDivElement>(null);
    const messageInputRef = useRef<HTMLTextAreaElement>(null);
    const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isCompactRef = useRef(false);
    const [isTopSlotOffscreen, setIsTopSlotOffscreen] = useState(false);
    const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
    const [editing, setEditing] = useState<{ id: string; body: string; maxLength: number } | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const [highlightedId, setHighlightedId] = useState<string | null>(null);
    const [forwarding, setForwarding] = useState<ForwardSource | null>(null);
    const { user } = useAuth();
    const pdfPreview = usePDFPreview();
    const isTicketClosed = ticket.status === 'CLOSED' || ticket.status === 'CANCELLED';
    const messageActions = useMessageActions(ticket.id);
    const pinActions = usePinActions(ticket.id);
    const reactionActions = useReactionActions(ticket.id);

    const startEdit = (message: ChatMessage) => {
        const quote = parseQuote(message.content);
        setReplyTo(null);
        const body = quote ? quote.body : message.content;
        // A reply is saved with its quote in front, so the body gets what is left of the limit.
        setEditing({ id: message.id, body, maxLength: MAX_MESSAGE_LENGTH - (message.content.length - body.length) });
    };
    /** A reply keeps its quote: only the body under it was in the box. */
    const saveEdit = async (body: string) => {
        if (!editing) return;
        const original = ticket.messages?.find((m) => m.id === editing.id);
        const quote = original ? parseQuote(original.content) : null;
        await messageActions.editMessage(editing.id, quote ? buildQuotedContent(quote.sender, quote.quote, body) : body);
        setEditing(null);
    };
    // Deleted elsewhere (an admin, another tab) while it is open in the composer: leave edit mode.
    const editedMessageGone = Boolean(editing && ticket.messages?.find((m) => m.id === editing.id)?.isDeleted);
    useEffect(() => {
        if (!editedMessageGone) return;
        setEditing(null);
        toast.info('Pesan yang Anda edit sudah dihapus');
    }, [editedMessageGone]);

    const confirmDelete = async () => {
        if (!deletingId) return;
        setIsDeleting(true);
        try {
            await messageActions.deleteMessage(deletingId);
            if (editing?.id === deletingId) setEditing(null);
            setDeletingId(null);
        } catch {
            // The API layer showed the error; the dialog stays so the user can retry or cancel.
        } finally {
            setIsDeleting(false);
        }
    };

    const ticketVariables = useMemo(() => ({
        user_name: ticket.requester?.fullName || ticket.customerSession?.fullName || ticket.user?.fullName || 'Customer',
        agent_name: user?.fullName || 'Agent',
        ticket_id: ticket.ticketNumber || ticket.id?.slice(0, 8) || '',
        category: ticket.category || '',
    }), [ticket, user]);

    const isStaff = Boolean(user?.role && user.role !== 'USER');
    const canViewInternalArchive = ticket.viewerAccess === 'handler';


    // Messages present when the ticket opens render settled; only later arrivals get the entrance
    // animation (the page is keyed per path, so this resets when another ticket opens).
    const [initialMessageIds] = useState(() => new Set((ticket.messages ?? []).map((m) => m.id)));

    const sortedMessages = useMemo(
        () => [...(ticket.messages ?? [])].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
        [ticket.messages],
    );

    // The opening report is already shown in the "Laporan awal" card, so its message is hidden.
    // It is the first message, repeats the description, and was saved with the ticket. Older
    // tickets filed by an agent on someone's behalf saved it with the agent as sender, so the
    // sender is not part of the test; the creation-time check keeps a later reply that repeats
    // the description visible.
    const genesisMessageId = useMemo(() => {
        if (sortedMessages.length === 0 || !ticket.description) return null;
        const first = sortedMessages[0];
        const savedWithTicket = Math.abs(new Date(first.createdAt).getTime() - new Date(ticket.createdAt).getTime()) <= GENESIS_WINDOW_MS;
        return first.content?.trim() === ticket.description.trim() && savedWithTicket ? first.id : null;
    }, [sortedMessages, ticket.description, ticket.createdAt]);

    // Files of the opening report: only the report's own message, never a later reply that happens to
    // be the first one with a file (that showed an agent's screenshot as the requester's attachment).
    const initialMessage = genesisMessageId ? sortedMessages.find((m) => m.id === genesisMessageId) : undefined;
    const initialAttachments = initialMessage?.attachments ?? [];

    // Follow the conversation only while the reader is at the bottom; scrolled up, new messages are counted instead.
    const nearBottomRef = useRef(true);
    const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);
    const [unseenCount, setUnseenCount] = useState(0);
    // Its own copy: initialMessageIds decides the entrance animation and must not grow.
    const seenMessageIdsRef = useRef(new Set(initialMessageIds));
    const scrollToBottom = useCallback(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), []);
    const hasTopSlot = Boolean(topSlot);
    const handleStreamScroll = () => {
        const stream = streamRef.current;
        if (!stream) return;
        const near = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= NEAR_BOTTOM_PX;
        nearBottomRef.current = near;
        setIsAwayFromBottom(!near);
        if (near) setUnseenCount(0);
        if (hasTopSlot) {
            setIsTopSlotOffscreen(stream.scrollTop > 24);
        }
        if (onScrollCompactChange) {
            const nextCompact = isCompactRef.current ? stream.scrollTop > 4 : stream.scrollTop > 24;
            if (nextCompact !== isCompactRef.current) {
                isCompactRef.current = nextCompact;
                onScrollCompactChange(nextCompact);
            }
        }
    };
    const jumpToLatest = () => {
        scrollToBottom();
        setUnseenCount(0);
    };

    // Opening the chat lands at the bottom at once; a smooth scroll here flashed the jump button.
    useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'auto' }); }, []);

    // On short viewports, once the in-stream top status bar exists while the chat opens at bottom,
    // surface the zero-height floating CTA/status entry so actions remain reachable without scrolling up.
    useEffect(() => {
        const stream = streamRef.current;
        if (!hasTopSlot || !stream) {
            setIsTopSlotOffscreen(false);
            return;
        }
        const offscreen = stream.scrollTop > 24 || stream.scrollHeight > stream.clientHeight + 24;
        setIsTopSlotOffscreen(offscreen);
        if (offscreen && onScrollCompactChange && !isCompactRef.current) {
            isCompactRef.current = true;
            onScrollCompactChange(true);
        }
    }, [hasTopSlot, onScrollCompactChange]);

    useEffect(() => () => {
        if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
    }, []);

    const isOwnTicket = Boolean(user?.id && ticket.user?.id === user.id);
    /** Staff handling the ticket: staff messages sit right (mockup). Requester views: own messages sit right. */
    const isAgentView = isStaff && ticket.viewerAccess !== 'requester';
    const rootIsOutgoing = !isAgentView && isOwnTicket;
    const userId = user?.id;
    const isOwn = useCallback((message: ChatMessage) => Boolean(
        message.sender?.id && userId && message.sender.id === userId
    ), [userId]);

    const isStaffSender = (message: ChatMessage) => {
        const role = message.sender?.role;
        if (role) return role !== 'USER';
        return isOwn(message) && isStaff;
    };
    const isOutgoing = (message: ChatMessage) => (isAgentView ? isStaffSender(message) : isOwn(message));
    const roleLabel = (message: ChatMessage) => {
        if (isOwn(message)) return undefined;
        if (isAgentView) return message.sender?.id && message.sender.id === ticket.user?.id ? 'Pemohon' : undefined;
        return isStaffSender(message) ? 'IT Support' : undefined;
    };

    /** Scroll to a message and flash it; false when it is not in the loaded thread. */
    const jumpToMessage = (targetId: string | null | undefined): boolean => {
        const id = targetId ? CSS.escape(targetId) : '';
        // System cards (e.g. resolution photos) carry their id on data-system-event.
        const target = targetId
            ? streamRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"], [data-system-event="${id}"]`)
            : null;
        if (!targetId || !target) return false;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(targetId);
        if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
        highlightTimeoutRef.current = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
        return true;
    };

    const jumpToQuoted = (message: ChatMessage) => {
        // Linked replies know their original; older ones are matched by sender and quoted text.
        const quote = parseQuote(message.content);
        const targetId = message.replyTo?.id ?? (quote ? findQuotedMessageId(sortedMessages, message.id, quote) : null);
        if (!jumpToMessage(targetId)) toast.info('Pesan asli tidak tersedia');
    };

    const scrollToRootIssue = () => {
        rootIssueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const scrollToStatusBar = () => {
        const stream = streamRef.current;
        if (stream) {
            stream.scrollTo?.({ top: 0, behavior: 'smooth' });
            stream.scrollTop = 0;
        }
        topSlotRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        setIsTopSlotOffscreen(false);
    };

    const replyToMessage = (messageId: string) => {
        const message = sortedMessages.find((m) => m.id === messageId);
        if (!message || message.isDeleted) return;
        setEditing(null);
        setReplyTo({ id: message.id, senderName: message.sender?.fullName || 'Unknown', content: quotableText(message.content) });
        messageInputRef.current?.focus();
    };

    React.useImperativeHandle(handleRef, () => ({
        jumpToMessage: (messageId: string) => {
            // The opening report is drawn as the root issue card, not as a message.
            if (messageId === genesisMessageId) scrollToRootIssue();
            else if (!jumpToMessage(messageId)) toast.info('Pesan belum dimuat, gulir ke atas untuk melihatnya');
        },
        replyToMessage,
        jumpToRootIssue: scrollToRootIssue,
        jumpToStatusBar: scrollToStatusBar,
        focusInput: () => {
            messageInputRef.current?.focus();
        },
    }));

    const typingUserNames = Object.values(typingUsers).map(toDisplayName);
    const typingText = typingUserNames.length === 0
        ? ''
        : typingUserNames.length === 1
            ? `${typingUserNames[0]} sedang mengetik…`
            : typingUserNames.length === 2
                ? `${typingUserNames[0]} dan ${typingUserNames[1]} sedang mengetik…`
                : `${typingUserNames[0]} dan ${typingUserNames.length - 1} lainnya sedang mengetik…`;

    const isBubble = isChatBubble;
    /** Messages in display order; system cards stay in place, internal notes only for staff. */
    const visibleMessages = sortedMessages.filter((m) => isShownInStream(m, genesisMessageId, canViewInternalArchive));
    const ictNoteAnchorId = useMemo(() => {
        if (!ictNote?.trim()) return null;
        let fallback: string | null = null;
        for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
            const phase = visibleMessages[i].systemEvent?.eformRequest?.phase;
            if (phase === 'FULFILLED' || phase === 'GRANTED') return visibleMessages[i].id;
            if (!fallback && phase) fallback = visibleMessages[i].id;
        }
        return fallback;
    }, [ictNote, visibleMessages]);
    const groupKey = (m: ChatMessage) => ({ senderId: m.sender?.id || m.sender?.fullName, isInternal: m.isInternal, createdAt: m.createdAt });
    const latestBubble = [...visibleMessages].reverse().find(isBubble);
    const announcement = useNewMessageAnnouncement(latestBubble, isOwn);

    useEffect(() => {
        const fresh = sortedMessages.filter((m) => !seenMessageIdsRef.current.has(m.id));
        if (fresh.length === 0) return;
        fresh.forEach((m) => seenMessageIdsRef.current.add(m.id));
        // The viewer's own send always brings them down to it.
        if (nearBottomRef.current || fresh.some(isOwn)) {
            scrollToBottom();
            return;
        }
        // Count only what the reader will find below: staff without note access do receive internal notes.
        const unseenBubbles = fresh.filter((m) => isChatBubble(m) && isShownInStream(m, genesisMessageId, canViewInternalArchive)).length;
        if (unseenBubbles > 0) setUnseenCount((count) => count + unseenBubbles);
    }, [sortedMessages, isOwn, scrollToBottom, genesisMessageId, canViewInternalArchive]);

    return (
        <div className="relative flex h-full flex-col overflow-hidden">
            {isTopSlotOffscreen && floatingSlot}
            {/* ── Main Messages Stream ── */}
            <div
                ref={streamRef}
                onScroll={handleStreamScroll}
                className={cn(
                    'chat-stream custom-scrollbar min-h-0 flex-1 overflow-y-auto',
                    topSlot ? 'as-scroll p-0' : 'px-3 py-4 sm:px-5 sm:py-[18px]',
                )}
            >
                {topSlot && <div ref={topSlotRef}>{topSlot}</div>}
                <div className={topSlot ? 'as-msgs px-3 py-4 sm:px-5 sm:py-[18px]' : undefined}>
                {/* Root issue (genesis report), drawn as the requester's first bubble */}
                <div ref={rootIssueRef} data-root-issue className={cn('chat-msg', rootIsOutgoing && 'is-out', hasMessageTable(ticket.description) && 'has-table')}>
                    <div className="chat-msg-av">
                        <UserAvatar user={ticket.user} size="xs" className="h-7 w-7 rounded-full text-[10.5px]" />
                    </div>
                    <div className="chat-msg-col">
                        <div className="chat-who">
                            {(() => {
                                const parts = [
                                    <b key="n">{isOwnTicket && !isAgentView ? 'Anda' : toDisplayName(ticket.user.fullName)}</b>,
                                    isAgentView && <span key="r" className="chat-role">Pemohon</span>,
                                    <time key="t" dateTime={ticket.createdAt} title={formatDateTimeID(ticket.createdAt)}>{formatDateTimeID(ticket.createdAt)}</time>,
                                    <span key="l" className="inline-flex items-center gap-1"><FileText className="h-3 w-3" aria-hidden="true" />Laporan awal</span>,
                                    // Filed on the requester's behalf: the report is theirs, the filer is named here.
                                    ticket.createdBy && ticket.createdBy.id !== ticket.user.id && <span key="f">Dibuat oleh {toDisplayName(ticket.createdBy.fullName)}</span>,
                                ].filter(Boolean);
                                return rootIsOutgoing ? parts.reverse() : parts;
                            })()}
                        </div>
                        <div className={cn('chat-bubble', rootIsOutgoing ? 'chat-bubble-out' : 'chat-bubble-in')}>
                            <p><b>{ticket.title}</b></p>
                            {ticket.description && hasMessageTable(ticket.description)
                                ? <MessageWithTables content={ticket.description} renderText={(text, key) => <p key={key} className="sheet-text whitespace-pre-wrap">{text}</p>} />
                                : <p className="whitespace-pre-wrap">
                                    {stripSheetFormat(ticket.description ?? '') || <span className="italic opacity-70">Tidak ada deskripsi tambahan.</span>}
                                </p>}
                            {initialAttachments.length > 0 && (
                                <div className="mt-2">
                                    <MessageAttachments
                                        attachments={initialAttachments}
                                        messageId={initialMessage?.id}
                                        attachmentInfo={initialMessage?.attachmentInfo}
                                        onImageClick={onImageClick}
                                        onPdfClick={(url, filename) => pdfPreview.openPreview(url, filename, 'PDF Attachment')}
                                        isRequester={!rootIsOutgoing}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Chat messages */}
                <div>
                    {visibleMessages.map((message, index) => {
                        const prev = visibleMessages[index - 1];
                        const next = visibleMessages[index + 1];
                        const newDay = !prev || !isSameDay(prev.createdAt, message.createdAt);
                        const separator = newDay ? <DateSeparator date={message.createdAt} /> : null;

                        const eformEvent = message.systemEvent?.eformRequest;
                        if (eformEvent) {
                            return (
                                <React.Fragment key={message.id}>
                                    {separator}
                                    <div className="chat-system-event" data-system-event={message.id}>
                                        <TicketEFormMessage ticketId={ticket.id} event={eformEvent} createdAt={message.createdAt}
                                            actorName={message.systemEvent?.actor?.name} reason={message.systemEvent?.reason}
                                            content={message.content}
                                            signatureSource={message.systemEvent?.signatureSource}
                                            savedForNext={message.systemEvent?.savedForNext}
                                            ticketMove={linkedTicketMove(message.systemEvent)}
                                            isRequester={Boolean(user?.id && user.id === ticket.user?.id)} />
                                    </div>
                                    {message.id === ictNoteAnchorId && ictNote && (
                                        <IctNoteCard note={ictNote} placement="chat" />
                                    )}
                                </React.Fragment>
                            );
                        }

                        const hardwareEvent = message.systemEvent?.hardwareRequest;
                        if (hardwareEvent) {
                            return (
                                <React.Fragment key={message.id}>
                                    {separator}
                                    <div className="chat-system-event" data-system-event={message.id}>
                                        <TicketHardwareMessage ticketId={ticket.id} event={hardwareEvent} createdAt={message.createdAt}
                                            actorName={message.systemEvent?.actor?.name} reason={message.systemEvent?.reason}
                                            content={message.content}
                                            signatureSource={message.systemEvent?.signatureSource}
                                            savedForNext={message.systemEvent?.savedForNext}
                                            ticketMove={linkedTicketMove(message.systemEvent)}
                                            isRequester={Boolean(user?.id && user.id === ticket.user?.id)} />
                                    </div>
                                </React.Fragment>
                            );
                        }

                        if (!isBubble(message)) {
                            // Messages from before structured events are rebuilt from their text, so history looks alike.
                            const activity = message.systemEvent?.changes?.length ? message.systemEvent : legacyActivityEvent(message.content);
                            return (
                                <React.Fragment key={message.id}>
                                    {separator}
                                    <div className="chat-system-event" data-system-event={message.id}>
                                        {activity ? (
                                            <ActivityEvent event={activity} createdAt={message.createdAt}
                                                audience={isAgentView ? 'staff' : 'requester'} />
                                        ) : <SystemMessageEvent
                                            audience={isAgentView ? 'staff' : 'requester'}
                                            content={message.content}
                                            createdAt={message.createdAt}
                                            attachments={message.attachments}
                                            signatureSource={message.systemEvent?.signatureSource}
                                            savedForNext={message.systemEvent?.savedForNext}
                                            onImageClick={onImageClick}
                                            onPdfClick={(url, filename) => pdfPreview.openPreview(url, filename, 'PDF Attachment')}
                                        />}
                                    </div>
                                </React.Fragment>
                            );
                        }

                        const isGroupStart = !isBubble(prev) || !prev || !continuesGroup(groupKey(prev), groupKey(message));
                        const isGroupEnd = !isBubble(next) || !next || !continuesGroup(groupKey(message), groupKey(next));

                        return (
                            <React.Fragment key={message.id}>
                                {separator}
                                <MessageBubble
                                    message={message}
                                    isOwn={isOwn(message)}
                                    isOutgoing={isOutgoing(message)}
                                    roleLabel={roleLabel(message)}
                                    isSticker={isStickerMessage(message)}
                                    isGroupStart={isGroupStart || newDay}
                                    isGroupEnd={isGroupEnd}
                                    isHighlighted={highlightedId === message.id}
                                    isArriving={!initialMessageIds.has(message.id)}
                                    tick={!isOutgoing(message) || message.isInternal ? undefined
                                        : isPendingMessage(message.id) ? 'pending'
                                            : readTick(message.createdAt, isAgentView ? ticket.userLastReadAt : ticket.agentLastReadAt)}
                                    reactions={toReactionChips(message.reactions, user?.id)}
                                    canReact={!message.isInternal && !isTicketClosed}
                                    // One reaction per person: picking another emoji replaces it on the server.
                                    onAddReaction={(emoji) => void reactionActions.react(message.id, emoji).catch((err) => showFallbackErrorToast(err, 'Gagal menambahkan reaksi'))}
                                    onRemoveReaction={() => void reactionActions.unreact(message.id).catch((err) => showFallbackErrorToast(err, 'Gagal menghapus reaksi'))}
                                    onReply={() => replyToMessage(message.id)}
                                    onForward={forwardSourceOf(message, setForwarding)}
                                    onEdit={canEditMessage(message, user?.id, isTicketClosed) && !isStickerMessage(message)
                                        // A table cannot be edited in the plain text box; delete and resend instead.
                                        && !hasMessageTable(message.content)
                                        ? () => startEdit(message) : undefined}
                                    onDelete={canDeleteMessage(message, user, isTicketClosed) ? () => setDeletingId(message.id) : undefined}
                                    onPin={canPinMessage(message, isTicketClosed) && !message.isPinned ? () => void pinActions.pin(message.id).catch((err) => showFallbackErrorToast(err, 'Gagal menyematkan pesan')) : undefined}
                                    onUnpin={message.isPinned && !isTicketClosed && Boolean(message.canUnpin || user?.role === 'ADMIN' || (user?.id && ticket.assignedTo?.id === user.id)) ? () => void pinActions.unpin(message.id).catch((err) => showFallbackErrorToast(err, 'Gagal melepas sematan pesan')) : undefined}
                                    onQuoteClick={() => jumpToQuoted(message)}
                                    onImageClick={onImageClick}
                                    onPdfClick={(url, filename) => pdfPreview.openPreview(url, filename, 'PDF Attachment')}
                                />
                            </React.Fragment>
                        );
                    })}
                    {ictNote && !ictNoteAnchorId && <IctNoteCard note={ictNote} placement="chat" />}
                </div>
                <div ref={messagesEndRef} />
                </div>
            </div>

            {isAwayFromBottom && (
                <div className="relative h-0">
                    <button type="button" className="chat-jump" aria-label="Lompat ke pesan terbaru" title="Lompat ke pesan terbaru" onClick={jumpToLatest}>
                        <ChevronsDown aria-hidden="true" />
                        {unseenCount > 0 && <span className="chat-jump-badge" aria-label={`${unseenCount} pesan baru`}>{unseenCount}</span>}
                    </button>
                </div>
            )}

            {/* Zero-height floating typing indicator outside `.chat-stream` so typing never shifts or steals stream height. */}
            {!isTicketClosed && (
                <div className="relative h-0 shrink-0">
                    <div
                        data-testid="chat-typing-bar"
                        className={cn(
                            'pointer-events-none absolute bottom-1.5 left-3 sm:left-5 z-10 flex max-w-[calc(100%-24px)] items-center gap-2 rounded-full bg-[hsl(var(--idesk-surface)/0.92)] px-2.5 py-0.5 text-xs text-[hsl(var(--idesk-text-secondary))] shadow-xs backdrop-blur-xs transition-opacity duration-150',
                            typingText ? 'opacity-100' : 'opacity-0',
                        )}
                    >
                        {typingText && (
                            <>
                                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 motion-reduce:animate-none" />
                                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:150ms] motion-reduce:animate-none" />
                                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:300ms] motion-reduce:animate-none" />
                                </span>
                                <span className="truncate">{typingText}</span>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Screen readers hear only "Pesan baru dari X"; bubbles, tool pills and the typing indicator stay silent. */}
            <div className="sr-only" role="status" data-testid="chat-announcer">
                {announcement && <p key={announcement.id}>{announcement.text}</p>}
            </div>

            {/* ── Input Area ── */}
            {isTicketClosed ? (
                <div
                    role="status"
                    className="chat-composer flex items-center justify-center gap-2 text-xs font-medium text-slate-600 safe-area-pb dark:text-slate-300"
                >
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>{CLOSED_TICKET_NOTICE}</span>
                </div>
            ) : (
                <ChatComposer
                    userId={user?.id}
                    inputRef={messageInputRef}
                    isStaff={isStaff}
                    canAddInternalNote={false}
                    showCannedResponses={showCannedResponses !== false && isAgentView}
                    ticketVariables={ticketVariables}
                    replyTo={replyTo}
                    onCancelReply={() => setReplyTo(null)}
                    editing={editing}
                    onCancelEdit={() => setEditing(null)}
                    onSaveEdit={saveEdit}
                    ticketId={ticket.id}
                    onSend={(content, files, isInternal, onProgress, mentioned) => onSendMessage(content, files, isInternal, onProgress, replyTo?.id, mentioned)}
                    onTypingStart={onTypingStart}
                    onTypingStop={onTypingStop}
                />
            )}

            <ConfirmationDialog
                isOpen={Boolean(deletingId)}
                variant="destructive"
                appearance="ticket"
                title="Hapus pesan?"
                description={'Pesan akan diganti dengan keterangan "Pesan ini telah dihapus" untuk semua peserta.'}
                confirmText="Hapus"
                cancelText="Batal"
                isLoading={isDeleting}
                onConfirm={() => void confirmDelete()}
                onCancel={() => setDeletingId(null)}
            />

            <ForwardMessageDialog
                source={forwarding}
                currentTicketId={ticket.id}
                sourceLabel={`#${ticket.ticketNumber || ticket.id.slice(0, 8)}`}
                isStaff={isStaff}
                onClose={() => setForwarding(null)}
            />

            <PDFPreviewModal
                isOpen={pdfPreview.isOpen}
                onClose={pdfPreview.closePreview}
                pdfUrl={pdfPreview.previewConfig?.url || ''}
                filename={pdfPreview.previewConfig?.filename || ''}
                title={pdfPreview.previewConfig?.title || ''}
            />
        </div>
    );
});

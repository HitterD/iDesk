import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { XCircle } from 'lucide-react';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { buildReplyForm } from '@/lib/ticketReplyForm';
import { toast } from 'sonner';
import { useAuth } from '@/stores/useAuth';
import { TICKET_OFFLINE_POLL_MS, useTicketSocket } from '@/hooks/useTicketSocket';
import { TicketChat, type TicketChatHandle } from '../../ticket-board/components/ticket-detail/TicketChat';
import { usePinActions } from '../../ticket-board/components/ticket-detail/usePinActions';
import { TicketHistory } from '../../ticket-board/components/ticket-detail/TicketHistory';
import { TicketMediaViewerDialog } from '../../ticket-board/components/ticket-detail/media/TicketMediaViewerDialog';
import { useTicketMediaViewer } from '../../ticket-board/components/ticket-detail/media/useTicketMediaViewer';
import { CancelTicketDialog, type CancelTicketPayload } from '../../ticket-board/components/ticket-detail/CancelTicketDialog';
import { InspectorDrawer, InspectorStrip, type InspectorSectionKey } from '../../ticket-board/components/ticket-detail/InspectorRailStrip';
import { useInspectorDrawerState, useIsNarrowInspector, useIsShortViewport } from '../../ticket-board/hooks/useTicketViewport';
import { Button } from '@/components/ui/button';
import { TicketDetail } from '../../ticket-board/components/ticket-detail/types';
import { KbSuggestionDialog } from '../../ticket-board/components/KbSuggestionDialog';
import { SELF_RESOLVABLE_STATUSES, isTerminalStatus } from '../../ticket-board/components/ticket-detail/constants';
import { ResolutionConfirmationBanner } from '../components/resolution/ResolutionConfirmationBanner';
import { AgentRatingForm } from '../components/resolution/AgentRatingForm';
import { getApiErrorMessage, isToastHandledByApi } from '../components/resolution/resolutionApi';
import {
    appendOptimisticMessage,
    reconcileOptimisticMessage,
    removeOptimisticMessage,
} from '@/lib/ticketMessageCache';
import { ClientTicketHeader } from '../components/ClientTicketHeader';
import { RequestFlowPanel } from '../../ticket-board/components/request-flow/RequestFlowPanel';
import { SignedFormChat } from '../../ticket-board/components/request-flow/UseAsSignedForm';
import { useRequestFlow } from '../../ticket-board/components/request-flow/useRequestFlow';
import { ClientTicketInspector } from '../components/ClientTicketInspector';
import { DetailTabs, countChatMessages, pinsOf, type DetailTab } from '../../ticket-board/components/ticket-detail/DetailTabs';
import { toUploadPercent, validateFiles } from '@/lib/file-validation';
import { useMarkNotificationsRead } from '@/features/notifications/hooks/useMarkNotificationsRead';
import '../../ticket-board/components/ticket-detail/ticket-detail-compact.css';


export const ClientTicketDetailPage: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    return <ClientTicketDetailContent key={id ?? ''} id={id} />;
};

const ClientTicketDetailContent: React.FC<{ id: string | undefined }> = ({ id }) => {
    useMarkNotificationsRead(id ? { ticketId: id } : null);
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { user } = useAuth();

    const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
    const [mainTab, setMainTab] = useState<DetailTab>('chat');
    const chatRef = useRef<TicketChatHandle>(null);
    const pinActions = usePinActions(id ?? '');
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const isNarrow = useIsNarrowInspector();
    const isShortViewport = useIsShortViewport();
    const { isDrawerOpen, setDrawerOpen, toggleDrawer } = useInspectorDrawerState(user?.id);
    const [activeSection, setActiveSection] = useState<InspectorSectionKey | null>(null);
    const [isHeaderCompact, setIsHeaderCompact] = useState(false);
    const [suggestionsOpen, setSuggestionsOpen] = useState(() =>
        Boolean(id && !sessionStorage.getItem(`idesk_kb_suggested_${id}`)),
    );

    const { isConnected, typingUsers, sendTypingStart, sendTypingStop } = useTicketSocket({
        ticketId: id,
    });

    // Record once per browser session that KB suggestions were surfaced for this ticket.
    useEffect(() => {
        if (!id || !suggestionsOpen) return;
        sessionStorage.setItem(`idesk_kb_suggested_${id}`, '1');
    }, [id, suggestionsOpen]);

    const { data: ticket, isLoading } = useQuery<TicketDetail>({
        queryKey: ['ticket', id],
        queryFn: async () => {
            const res = await api.get(`/tickets/${id}`);
            return res.data;
        },
        enabled: !!id,
        staleTime: 5000,
        // Socket is the primary channel; poll only while it's down so replies still arrive.
        refetchInterval: isConnected ? false : TICKET_OFFLINE_POLL_MS,
    });

    // Every picture and video of the ticket, oldest first; internal notes only for the handling team (as in the chat).
    const mediaViewer = useTicketMediaViewer(ticket?.messages, ticket?.viewerAccess === 'handler');

    // A Hardware / E-Form ticket is driven by its request flow; the requester and the approver answer from its panel.
    const isRequestTicket = Boolean(ticket?.isNonSla || ticket?.requestKind) || ticket?.ticketType === 'HARDWARE_REQUEST' || ticket?.ticketType === 'EFORM_REQUEST';
    const { data: requestFlow } = useRequestFlow(id, isRequestTicket);
    const isDraftFlow = requestFlow?.phase === 'draft';

    // A draft opens at its review card; the chat otherwise opens at the newest message.
    useEffect(() => {
        if (isDraftFlow && mainTab === 'chat') chatRef.current?.jumpToStatusBar();
    }, [isDraftFlow, mainTab]);

    const replyMutation = useMutation({
        mutationFn: async ({ formData, onUploadProgress }: { formData: FormData; onUploadProgress?: (percent: number) => void }) => {
            const res = await api.post(`/tickets/${id}/reply`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
                skipToast: true,
                onUploadProgress: (e) => onUploadProgress?.(toUploadPercent(e.loaded, e.total)),
            });
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
        },
        // e.g. 400 'Tiket sudah ditutup...' when the ticket was closed meanwhile.
        onError: (error) => toast.error(getApiErrorMessage(error, 'Gagal mengirim balasan')),
    });

    const cancelMutation = useMutation({
        mutationFn: async (payload: CancelTicketPayload) => {
            const res = await api.patch(`/tickets/${id}/cancel`, payload, { skipToast: true });
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            toast.success('Tiket berhasil dibatalkan');
            setIsCancelDialogOpen(false);
        },
    });

    const handleSendMessage = async (
        content: string,
        files?: FileList | null,
        isInternal?: boolean,
        onUploadProgress?: (percent: number) => void,
        replyToId?: string,
        mentionedUserIds?: string[],
    ) => {
        if (files && files.length > 0) {
            const validation = validateFiles(Array.from(files));
            if (!validation.valid) {
                toast.error(validation.error);
                // Reject so TicketChat keeps the draft for the user to fix.
                throw new Error(validation.error);
            }
        }
        const formData = buildReplyForm({ content, files, isInternal, replyToId, mentionedUserIds });
        const previewUrls = files ? Array.from(files).map((f) => URL.createObjectURL(f)) : [];
        const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        if (id) {
            appendOptimisticMessage(queryClient, id, {
                id: tempId,
                content,
                isInternal: Boolean(isInternal),
                isSystemMessage: false,
                createdAt: new Date().toISOString(),
                sender: {
                    id: user?.id || '',
                    fullName: user?.fullName || 'User',
                },
                attachments: previewUrls,
            });
        }

        try {
            const saved = await replyMutation.mutateAsync({ formData, onUploadProgress });
            if (id) reconcileOptimisticMessage(queryClient, id, tempId, saved);
        } catch (error) {
            if (id) removeOptimisticMessage(queryClient, id, tempId);
            throw error;
        } finally {
            previewUrls.forEach((url) => URL.revokeObjectURL(url));
        }
    };

    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center h-full gap-3">
                <div className="animate-spin w-8 h-8 border-3 border-primary border-t-transparent rounded-full" />
                <p className="text-xs text-muted-foreground font-medium">Memuat detail tiket...</p>
            </div>
        );
    }

    if (!ticket) {
        return (
            <div className="flex flex-col items-center justify-center h-full gap-4 text-center p-6">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
                    <XCircle className="w-6 h-6" />
                </div>
                <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">Ticket not found</h2>
                    <p className="text-xs text-slate-500 mt-1">Tiket yang Anda cari tidak ditemukan atau telah dihapus.</p>
                </div>
                <button
                    onClick={() => navigate('/client/my-tickets')}
                    className="px-4 py-2 bg-primary text-primary-foreground rounded-xl text-xs font-bold hover:bg-primary/90 transition-all cursor-pointer"
                >
                    Kembali ke My Tickets
                </button>
            </div>
        );
    }

    const isClosed = isTerminalStatus(ticket.status);
    const isChatLocked = ticket.status === 'CLOSED' || ticket.status === 'CANCELLED';
    const isRequester = Boolean(user?.id) && ticket.user?.id === user?.id;
    // A request ticket closes through its own confirmation step, not by "Masalah sudah selesai".
    const canSelfResolve = isRequester && SELF_RESOLVABLE_STATUSES.includes(ticket.status) && !isRequestTicket;
    const pinsWithAccess = pinsOf(ticket.messages).map((p) => ({
        ...p,
        canUnpin: Boolean(p.canUnpin || user?.role === 'ADMIN' || (user?.id && ticket.assignedTo?.id === user?.id)),
    }));

    const handleToggleSidebar = () => {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            setMainTab(prev => (prev === 'details' ? 'chat' : 'details'));
        } else if (isNarrow) {
            toggleDrawer();
        } else {
            setIsSidebarOpen(prev => !prev);
        }
    };

    const handleSelectInspectorSection = (key: InspectorSectionKey) => {
        if (isDrawerOpen && (activeSection === key || (!activeSection && key === 'prog'))) {
            setDrawerOpen(false);
        } else {
            setActiveSection(key);
            setDrawerOpen(true);
        }
    };

    const handleTabChange = (tab: DetailTab) => {
        setMainTab(tab);
        if (tab !== 'chat') setIsHeaderCompact(false);
    };

    const requestPanelProps = { ticketId: ticket.id, ticketTitle: ticket.title, ticketNumber: ticket.ticketNumber ?? ticket.id, requesterId: ticket.user?.id, requesterName: ticket.user?.fullName ?? undefined, createdBy: ticket.createdBy ?? null, onOpenDocument: () => handleTabChange('document') };
    const requestKind = requestFlow?.kind ?? ticket.requestKind ?? (ticket.ticketType === 'HARDWARE_REQUEST' ? 'HARDWARE' : 'EFORM');
    const statusBarEl = isRequestTicket ? <RequestFlowPanel slot="bar" {...requestPanelProps} hideDraftCard={mainTab !== 'chat'} /> : null;
    // A draft's review card is taller than any screen leaves room for, so it always scrolls with the conversation.
    const statusBarInsideChat = Boolean(statusBarEl && (isShortViewport || isDraftFlow) && mainTab === 'chat');

    return (
        <div key={id} className="flex h-full w-full flex-col overflow-hidden text-slate-900 dark:text-slate-200">
          <div className={cn('ticket-detail', isNarrow && 'is-narrow')}>
            <section className="ticket-detail-surface relative flex-1" aria-label="Percakapan">
            {/* ── Compact single-row header ── */}
            <ClientTicketHeader
                ticket={ticket}
                isCompact={isHeaderCompact}
                isConnected={isConnected}
                onJumpToRoot={() => chatRef.current?.jumpToRootIssue()}
                onCancel={() => setIsCancelDialogOpen(true)}
                isSidebarOpen={isNarrow ? isDrawerOpen : isSidebarOpen}
                onToggleSidebar={handleToggleSidebar}
                canSelfResolve={canSelfResolve}
                canCancel={isRequester && !isRequestTicket}
                flow={requestFlow ? { kind: requestFlow.kind, phase: requestFlow.phase, phaseLabel: requestFlow.phaseLabel, administrativeClosureReason: requestFlow.administrativeClosureReason, phaseSince: requestFlow.phaseSince, installScheduledAt: requestFlow.installScheduledAt, installScheduleMissed: requestFlow.installScheduleMissed } : undefined}
                tabs={(
                    <DetailTabs
                        requestDocumentVersion={isRequestTicket ? requestFlow?.documentVersion ?? null : undefined}
                        value={mainTab}
                        onChange={handleTabChange}
                        messageCount={countChatMessages(ticket.messages)}
                        pins={pinsWithAccess}
                        onJumpToPin={(pinId) => chatRef.current?.jumpToMessage(pinId)}
                        onUnpinPin={isChatLocked ? undefined : (pinId) => void pinActions.unpin(pinId).catch((err) => {
                            if (!isToastHandledByApi(err)) toast.error('Gagal melepas sematan pesan');
                        })}
                    />
                )}
            />

                {/* Status bar stays above chat on tall screens (>= 800 px) or non-chat tabs; moves inside `.chat-stream` on short screens. */}
                {!statusBarInsideChat && statusBarEl}

                {/* Conversation / Activity / Mobile Details */}
                <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">

                    {/* Requester confirmation of an agent-resolved ticket */}
                    {isRequester && !isRequestTicket && ticket.status === 'RESOLVED' && (
                        <ResolutionConfirmationBanner ticketId={ticket.id} deadlineAt={ticket.resolutionDeadlineAt} />
                    )}

                    {/* Optional per-agent rating once the ticket is closed */}
                    {isRequester && ticket.status === 'CLOSED' && <AgentRatingForm ticketId={ticket.id} />}

                    {/* Tab Content */}
                    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                        {mainTab === 'chat' ? (
                            <SignedFormChat ticketId={requestFlow?.kind === 'EFORM' ? ticket.id : null} onOpenDocument={requestPanelProps.onOpenDocument}>
                                <TicketChat
                                    ref={chatRef}
                                    ticket={ticket}
                                    isConnected={isConnected}
                                    onSendMessage={handleSendMessage}
                                    onImageClick={mediaViewer.open}
                                    typingUsers={typingUsers}
                                    onTypingStart={() => sendTypingStart({ fullName: user?.fullName || 'User' })}
                                    onTypingStop={sendTypingStop}
                                    showCannedResponses={false}
                                    topSlot={statusBarInsideChat ? statusBarEl : undefined}
                                    ictNote={requestFlow?.eform?.ictNote}
                                    floatingSlot={statusBarInsideChat ? (
                                        <RequestFlowPanel
                                            slot="float"
                                            {...requestPanelProps}
                                            onJumpToBar={() => chatRef.current?.jumpToStatusBar()}
                                        />
                                    ) : undefined}
                                    onScrollCompactChange={setIsHeaderCompact}
                                />
                            </SignedFormChat>
                        ) : mainTab === 'document' && isRequestTicket ? (
                            <div className="chat-stream flex-1 overflow-y-auto custom-scrollbar p-4">
                                <RequestFlowPanel slot="document" {...requestPanelProps} />
                            </div>
                        ) : mainTab === 'details' ? (
                            <div className={cn('chat-stream flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-4 pb-20', !isRequestTicket && 'space-y-3')}>
                                {isRequestTicket ? (
                                    <RequestFlowPanel slot="details" {...requestPanelProps} sideSlot={<ClientTicketInspector ticket={ticket} />} />
                                ) : (
                                    <ClientTicketInspector ticket={ticket} />
                                )}
                                {!isClosed && !isRequestTicket && (
                                    <div className="ticket-panel">
                                        <Button variant="danger" className="w-full" onClick={() => setIsCancelDialogOpen(true)}>
                                            <XCircle aria-hidden="true" /><span>Batalkan tiket</span>
                                        </Button>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="chat-stream flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6">
                                <TicketHistory ticket={ticket} audience="requester" />
                            </div>
                        )}
                    </div>
                </div>

                {/* Overlay inspector drawer when viewport < 1440 px */}
                {isNarrow && (
                    <InspectorDrawer
                        isOpen={isDrawerOpen}
                        activeSection={activeSection}
                        onClose={() => setDrawerOpen(false)}
                    >
                        {isRequestTicket && <RequestFlowPanel slot="rail" {...requestPanelProps} />}
                        <ClientTicketInspector ticket={ticket} />
                    </InspectorDrawer>
                )}
            </section>

                {/* Narrow desktop (< 1440 px): 56 px icon strip; Wide desktop (>= 1440 px): full inspector column */}
                {isNarrow ? (
                    <InspectorStrip
                        isRequestTicket={isRequestTicket}
                        requestKind={requestKind}
                        isOpen={isDrawerOpen}
                        activeSection={activeSection}
                        onSelectSection={handleSelectInspectorSection}
                    />
                ) : isSidebarOpen && (
                    <aside className="ticket-detail-inspector hidden lg:flex custom-scrollbar" aria-label="Info tiket">
                        {isRequestTicket && <RequestFlowPanel slot="rail" {...requestPanelProps} />}
                        <ClientTicketInspector ticket={ticket} />
                    </aside>
                )}
          </div>

            {/* Every picture and video of the ticket, oldest first */}
            <TicketMediaViewerDialog viewer={mediaViewer} chatRef={chatRef} canReply={!isChatLocked} />

            {/* Cancel dialog: a reason is required */}
            <CancelTicketDialog
                isOpen={isCancelDialogOpen}
                ticket={{ id: ticket.id, ticketNumber: ticket.ticketNumber, title: ticket.title }}
                onClose={() => setIsCancelDialogOpen(false)}
                onConfirm={(payload) => cancelMutation.mutateAsync(payload)}
                isLoading={cancelMutation.isPending}
            />

            {/* KB suggestion popup after visiting a fresh ticket */}
            <KbSuggestionDialog
                isOpen={suggestionsOpen}
                onClose={() => setSuggestionsOpen(false)}
                ticketId={id || ''}
                basePath="/client/kb"
            />
        </div>
    );
};

export default ClientTicketDetailPage;

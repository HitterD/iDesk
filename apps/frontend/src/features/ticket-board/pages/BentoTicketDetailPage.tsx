import { canEditRequest } from '../components/request-flow/approvalLabels';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { buildReplyForm } from '@/lib/ticketReplyForm';
import { TICKET_OFFLINE_POLL_MS, useTicketSocket } from '@/hooks/useTicketSocket';
import { useAuth } from '@/stores/useAuth';
import { TicketDetail, Agent, SlaAdjustmentReasonCategory } from '../components/ticket-detail/types';
import { isTerminalStatus } from '../components/ticket-detail/constants';
import { ImageLightbox } from '../components/ticket-detail/ImageLightbox';
import { TicketHeader } from '../components/ticket-detail/TicketHeader';
import { RequestFlowPanel } from '../components/request-flow/RequestFlowPanel';
import {
    handleFinalStepConflict,
    hasOfferedSlots,
    headerResolveTooltip,
    isFinalStepPhase,
    isRequestFlowResolveBlocked,
    requestNextStepMessage,
} from '../components/request-flow/requestFinalStep';
import { useRequestFlow } from '../components/request-flow/useRequestFlow';
import { TicketNotesAction } from '../components/ticket-detail/notes/TicketNotesAction';
import { TicketChat, type TicketChatHandle } from '../components/ticket-detail/TicketChat';
import { usePinActions } from '../components/ticket-detail/usePinActions';
import { TicketHistory } from '../components/ticket-detail/TicketHistory';
import { TicketSidebar, type StatusChangeExtra } from '../components/ticket-detail/TicketSidebar';
import { TicketForwardDialog, type ForwardTargetTeam } from '../components/TicketForwardDialog';
import { ExtendSlaModal } from '../components/ticket-detail/ExtendSlaModal';
import { SetTicketReminderModal } from '../components/ticket-detail/SetTicketReminderModal';
import { TicketDetailSkeleton } from '../components/TicketDetailSkeleton';
import { KbSuggestionDialog } from '../components/KbSuggestionDialog';
import { useTicketShortcuts } from '@/hooks/useTicketShortcuts';
import { AlertTriangle } from 'lucide-react';
import { DetailTabs, countChatMessages, pinsOf, type DetailTab } from '../components/ticket-detail/DetailTabs';
import { TicketAttributes } from '../types';
import { toUploadPercent, validateFiles } from '@/lib/file-validation';
import { getApiErrorMessage, isToastHandledByApi } from '@/features/client/components/resolution/resolutionApi';
import {
    appendOptimisticMessage,
    reconcileOptimisticMessage,
    removeOptimisticMessage,
} from '@/lib/ticketMessageCache';
import { PDFPreviewModal, usePDFPreview } from '@/features/reports/components/PDFPreviewModal';
import { useMarkNotificationsRead } from '@/features/notifications/hooks/useMarkNotificationsRead';
import { isHandledByTakeoverDialog, useStatusTakeover, type TakeoverOptions } from '../hooks/useStatusTakeover';
import { ReassignConfirmDialog } from '../components/ReassignConfirmDialog';
import { StatusChangeCancelledError } from '../components/ticket-detail/statusChangeCancelled';
import type { CancelTicketPayload } from '../components/ticket-detail/CancelTicketDialog';

/** Opens the latest document PDF of a request ticket in a new tab. */
async function downloadRequestPdf(ticketId: string, version: number): Promise<void> {
    try {
        const response = await api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' });
        const url = URL.createObjectURL(response.data as Blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
        toast.error('Gagal mengunduh dokumen');
    }
}

export const BentoTicketDetailPage: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    return <BentoTicketDetailContent key={id ?? ''} id={id} />;
};

const BentoTicketDetailContent: React.FC<{ id: string | undefined }> = ({ id }) => {
    useMarkNotificationsRead(id ? { ticketId: id } : null);
    const queryClient = useQueryClient();
    const { user } = useAuth();
    const [lightboxImage, setLightboxImage] = useState<string | null>(null);
    const [forwardOpen, setForwardOpen] = useState(false);
    const [extendSlaOpen, setExtendSlaOpen] = useState(false);
    const [reminderOpen, setReminderOpen] = useState(false);
    const [mainTab, setMainTab] = useState<DetailTab>('chat');
    const chatRef = useRef<TicketChatHandle>(null);
    const pinActions = usePinActions(id ?? '');
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [suggestionsOpen, setSuggestionsOpen] = useState(() =>
        Boolean(id && !sessionStorage.getItem(`idesk_kb_suggested_${id}`)),
    );
    const [resolveOpen, setResolveOpen] = useState(false);
    const chatSectionRef = useRef<HTMLDivElement>(null);
    const pdfPreview = usePDFPreview();

    // Record once per browser session that KB suggestions were surfaced for this ticket.
    useEffect(() => {
        if (!id || !suggestionsOpen) return;
        sessionStorage.setItem(`idesk_kb_suggested_${id}`, '1');
    }, [id, suggestionsOpen]);

    // Use authenticated user from auth store
    const currentUser = user ? { id: user.id, fullName: user.fullName } : { id: '', fullName: '' };

    // Presence is subscribed app-wide by PresenceProvider; this page only reads it.

    // Real-time socket connection for live chat
    const { isConnected, typingUsers, sendTypingStart, sendTypingStop } = useTicketSocket({
        ticketId: id,
        onNewMessage: () => {
            // Socket hook handles query invalidation
        },
    });

    // Fetch ticket attributes
    const { data: attributes = { categories: [], priorities: [], devices: [], software: [] } } = useQuery<TicketAttributes>({
        queryKey: ['ticket-attributes'],
        queryFn: async () => {
            const res = await api.get('/ticket-attributes');
            return res.data;
        },
        staleTime: 5 * 60 * 1000,
    });

    const { data: ticket, isLoading } = useQuery<TicketDetail>({
        queryKey: ['ticket', id],
        queryFn: async () => {
            const res = await api.get(`/tickets/${id}`);
            return res.data;
        },
        staleTime: 5000,
        // Socket is the primary channel; poll only while it's down so replies still arrive.
        refetchInterval: isConnected ? false : TICKET_OFFLINE_POLL_MS,
    });

    // A Hardware / E-Form ticket is driven by its request flow; ordinary tickets never load it.
    const isRequestTicket = Boolean(ticket?.isNonSla || ticket?.requestKind) || ticket?.ticketType === 'HARDWARE_REQUEST' || ticket?.ticketType === 'EFORM_REQUEST';
    const { data: requestFlow } = useRequestFlow(id, isRequestTicket);
    const [requestAction, setRequestAction] = useState<{ kind: 'edit' | 'resolve'; ticketId: string } | null>(null);

    const isAdmin = user?.role === 'ADMIN';
    const resolvedTicketType = useMemo(() => {
        if (!ticket) return null;
        if (ticket.handlingTeam === 'MOBILE_DEV' || ticket.ticketType === 'MOBILE_DEV_REQUEST' || ticket.category === 'MOBILE_DEV_REQUEST' || ticket.category?.toLowerCase().includes('mobile')) {
            return 'MOBILE_DEV_REQUEST';
        }
        if (ticket.handlingTeam === 'WEB_DEV' || ticket.ticketType === 'WEB_DEV_REQUEST' || ticket.category === 'WEB_DEV_REQUEST' || ticket.category?.toLowerCase().includes('web')) {
            return 'WEB_DEV_REQUEST';
        }
        if (ticket.handlingTeam === 'ORACLE_DEV' || ticket.ticketType === 'ORACLE_REQUEST' || ticket.category === 'ORACLE_REQUEST' || ticket.category?.toLowerCase().includes('oracle') || ticket.category?.toLowerCase().includes('k2')) {
            return 'ORACLE_REQUEST';
        }
        return null;
    }, [ticket]);

    const isDeveloperTicket = Boolean(resolvedTicketType);

    const { data: agents = [] } = useQuery<Agent[]>({
        queryKey: ['agents', resolvedTicketType || 'general', (isAdmin || isDeveloperTicket) ? 'all' : user?.siteId],
        queryFn: async () => {
            const params = new URLSearchParams();
            if (!isAdmin && !isDeveloperTicket && user?.siteId) {
                params.set('siteId', user.siteId);
            }
            if (resolvedTicketType) {
                params.set('ticketType', resolvedTicketType);
            }
            if (ticket?.category) {
                params.set('category', ticket.category);
            }
            const res = await api.get(`/users/agents?${params.toString()}`);
            return res.data;
        },
        enabled: Boolean(ticket),
    });

    // Fetch SLA configs for priorities
    const { data: slaConfigs = [] } = useQuery<{ id: string; priority: string; resolutionTimeMinutes: number }[]>({
        queryKey: ['sla-configs'],
        queryFn: async () => {
            const res = await api.get('/sla-config');
            return res.data;
        },
    });

    // Keyboard shortcuts for ticket actions
    useTicketShortcuts({
        onReply: () => {
            if (!ticket || ticket.status === 'CLOSED' || ticket.status === 'CANCELLED') return;
            setMainTab('chat');
            chatRef.current?.focusInput();
            requestAnimationFrame(() => chatRef.current?.focusInput());
        },
        onResolve: () => {
            if (ticket && !isRequestTicket && !isTerminalStatus(ticket.status) && ticket.viewerAccess !== 'requester') {
                setResolveOpen(true);
            }
        },
        onCopyTicketNumber: () => toast.success('Ticket number copied!'),
    }, { enabled: !!ticket, ticketNumber: ticket?.ticketNumber });

    const [isResolving, setIsResolving] = useState(false);

    const handleResolveTicket = useCallback(async (resolutionNote?: string, files?: File[]) => {
        if (!ticket || isTerminalStatus(ticket.status)) return;

        setIsResolving(true);
        try {
            await api.patch(`/tickets/${id}/status`, { status: 'RESOLVED' }, { skipToast: true });

            const noteText = resolutionNote?.trim() || 'Masalah pada tiket ini telah berhasil diselesaikan.';
            const statementContent = `✅ Tiket Dinyatakan Selesai (Resolved)\n\n📌 Tindakan & Solusi:\n${noteText}`;

            const formData = new FormData();
            formData.append('content', statementContent);
            formData.append('mentionedUserIds', JSON.stringify([]));
            formData.append('isInternal', 'false');
            if (files && files.length > 0) {
                Array.from(files).forEach((file) => {
                    formData.append('files', file);
                });
            }

            try {
                await api.post(`/tickets/${id}/reply`, formData, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                    skipToast: true,
                });
                toast.success('Tiket berhasil diselesaikan');
            } catch (replyErr: unknown) {
                toast.error(getApiErrorMessage(replyErr, 'Tiket berstatus Resolved, namun pesan penyelesaian gagal dikirim'));
            }
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        } catch (err: unknown) {
            if (!handleFinalStepConflict(err, () => setRequestAction({ kind: 'resolve', ticketId: ticket.id }))) {
                toast.error(getApiErrorMessage(err, 'Gagal menyelesaikan tiket'));
            }
            throw err;
        } finally {
            setIsResolving(false);
        }
    }, [ticket, id, queryClient]);

    const handleRequestResolve = useCallback(() => {
        if (!ticket) return;
        const phase = requestFlow?.phase ?? ticket.flowPhase ?? null;
        const slotsOffered = hasOfferedSlots(requestFlow);
        if (isFinalStepPhase(phase)) {
            setRequestAction({ kind: 'resolve', ticketId: ticket.id });
            return;
        }
        toast.info(requestNextStepMessage(phase, { slotsOffered }));
    }, [ticket, requestFlow]);

    const statusTakeover = useStatusTakeover();
    const { request: requestStatusTakeover } = statusTakeover;

    // Status changes go through the PIC takeover confirmation (skipToast: its 409 opens a dialog).
    const handleStatusChange = useCallback(async (status: string, extra?: StatusChangeExtra) => {
        if (!ticket) return;
        const send = async (takeover: TakeoverOptions) => {
            try {
                await api.patch(`/tickets/${id}/status`, { status, ...takeover, ...extra }, { skipToast: true });
            } catch (err) {
                if (
                    !isHandledByTakeoverDialog(err, takeover) &&
                    !handleFinalStepConflict(err, () => setRequestAction({ kind: 'resolve', ticketId: ticket.id }))
                ) {
                    toast.error(getApiErrorMessage(err, 'Failed to update status'));
                }
                throw err;
            }
        };
        const applied = await requestStatusTakeover(ticket, status, send);
        if (!applied) throw new StatusChangeCancelledError();
        queryClient.invalidateQueries({ queryKey: ['ticket', id] });
        queryClient.invalidateQueries({ queryKey: ['tickets'] });
        queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    }, [ticket, id, queryClient, requestStatusTakeover]);

    // Auto-save per-field handler
    const handleFieldChange = useCallback(async (
        field: 'assignee' | 'status' | 'priority' | 'category' | 'device',
        value: string,
        reasonOrNote?: string,
        files?: File[],
        extra?: StatusChangeExtra,
    ) => {
        if (field === 'status' && value === 'RESOLVED') {
            await handleResolveTicket(reasonOrNote, files);
            return;
        }
        if (field === 'status') {
            await handleStatusChange(value, extra);
            return;
        }

        const endpointMap = {
            assignee: `/tickets/${id}/assign`,
            priority: `/tickets/${id}/priority`,
            category: `/tickets/${id}/category`,
            device: `/tickets/${id}/device`,
        };
        const bodyMap = {
            assignee: { assigneeId: value || undefined, reason: reasonOrNote },
            priority: { priority: value },
            category: { category: value },
            device: { device: value },
        };
        try {
            await api.patch(endpointMap[field], bodyMap[field]);
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            if (field === 'assignee') {
                queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
            }
        } catch {
            toast.error(`Failed to update ${field}`);
            throw new Error(`Failed to update ${field}`);
        }
    }, [id, queryClient, handleResolveTicket, handleStatusChange]);

    const handleRescheduleVendorVisit = useCallback(async (vendorVisitAt: string, vendorNote: string) => {
        try {
            await api.patch(`/tickets/${id}/vendor-visit`, { vendorVisitAt, vendorNote }, { skipToast: true });
            toast.success('Jadwal vendor diperbarui');
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengubah jadwal vendor'));
            throw err;
        }
    }, [id, queryClient]);

    const handleForwardTicket = useCallback(async (targetTeam: ForwardTargetTeam, reason: string, targetSiteId?: string) => {
        try {
            await api.post(`/tickets/${id}/forward`, targetSiteId ? { targetTeam, reason, targetSiteId } : { targetTeam, reason });
            toast.success(targetSiteId ? 'Tiket berhasil diteruskan ke site tujuan' : 'Ticket berhasil diteruskan ke tim lain');
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'Gagal meneruskan tiket'));
            throw err;
        }
    }, [id, queryClient]);

    const cancelMutation = useMutation({
        mutationFn: async (payload: CancelTicketPayload) => {
            const res = await api.patch(`/tickets/${id}/cancel`, payload, { skipToast: true });
            return res.data;
        },
        onSuccess: () => {
            toast.success('Tiket berhasil dibatalkan');
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        },
    });

    // The dialog shows the server message (e.g. a too-short "Lainnya" note) and stays open on failure.
    const handleCancelTicket = (payload: CancelTicketPayload) => cancelMutation.mutateAsync(payload);

    const handleSendMessage = async (
        content: string,
        files?: FileList | null,
        isInternal: boolean = false,
        onUploadProgress?: (percent: number) => void,
        replyToId?: string,
        mentionedUserIds?: string[],
    ) => {
        if (files && files.length > 0) {
            const validation = validateFiles(Array.from(files));
            if (!validation.valid) {
                toast.error(validation.error);
                // Reject (not return) so TicketChat keeps the draft instead of clearing it.
                throw new Error(validation.error);
            }
        }

        // Optimistic update
        const previewUrls = files ? Array.from(files).map((f) => URL.createObjectURL(f)) : [];
        const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const optimisticMessage = {
            id: tempId,
            content,
            isInternal,
            isSystemMessage: false,
            createdAt: new Date().toISOString(),
            sender: {
                id: currentUser.id,
                fullName: currentUser.fullName,
            },
            attachments: previewUrls,
        };

        if (id) appendOptimisticMessage(queryClient, id, optimisticMessage);

        try {
            const formData = buildReplyForm({ content, files, isInternal, replyToId, mentionedUserIds });

            const res = await api.post(`/tickets/${id}/reply`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
                skipToast: true,
                onUploadProgress: (e) => onUploadProgress?.(toUploadPercent(e.loaded, e.total)),
            });

            if (id) reconcileOptimisticMessage(queryClient, id, tempId, res?.data);
            if (!isInternal) {
                toast.success('Message sent');
            }
            await queryClient.invalidateQueries({ queryKey: ['ticket', id] });
        } catch (error) {
            if (id) removeOptimisticMessage(queryClient, id, tempId);
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            toast.error(getApiErrorMessage(error, 'Gagal mengirim pesan'));
            throw error;
        } finally {
            // The optimistic previews are replaced by server URLs once the ticket refetches.
            previewUrls.forEach((url) => URL.revokeObjectURL(url));
        }
    };

    const extendSlaMutation = useMutation({
        mutationFn: async (data: {
            reasonCategory: string;
            reasonText: string;
            newTargetDate?: string;
            minutes?: number;
        }) => {
            return api.post(`/tickets/${id}/sla/extend`, data);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            toast.success('Target SLA berhasil diperpanjang');
            setExtendSlaOpen(false);
        },
        onError: (err: unknown) => {
            toast.error(getApiErrorMessage(err, 'Gagal memperpanjang target SLA'));
        },
    });

    const handleExtendSla = async (data: {
        reasonCategory: SlaAdjustmentReasonCategory;
        reasonText: string;
        newTargetDate?: string;
        minutes?: number;
    }) => {
        await extendSlaMutation.mutateAsync(data);
    };

    if (isLoading) {
        return <TicketDetailSkeleton />;
    }
    if (!ticket) return <div className="p-8 text-center text-rose-500 font-medium">Ticket not found</div>;

    const isClosed = isTerminalStatus(ticket.status);
    const isChatLocked = ticket.status === 'CLOSED' || ticket.status === 'CANCELLED';
    // Filed by me but handled by another team: view & chat only.
    const isRequesterView = ticket.viewerAccess === 'requester';
    const canAct = !isClosed && !isRequesterView;
    const canExtendSla = canAct && !isRequestTicket && (isAdmin || Boolean(user?.role?.startsWith('AGENT')));
    const shouldInterceptResolve = isRequestTicket && isRequestFlowResolveBlocked(requestFlow?.phase ?? ticket.flowPhase ?? null);
    const pinsWithAccess = pinsOf(ticket.messages).map((p) => ({
        ...p,
        canUnpin: Boolean(p.canUnpin || isAdmin || (user?.id && ticket.assignedTo?.id === user.id)),
    }));

    const handleToggleSidebar = () => {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            setMainTab(prev => (prev === 'details' ? 'chat' : 'details'));
        } else {
            setIsSidebarOpen(prev => !prev);
        }
    };

    const requestPanelProps = { ticketId: ticket.id, ticketTitle: ticket.title, ticketNumber: ticket.ticketNumber ?? ticket.id, requesterId: ticket.user?.id, requesterName: ticket.user?.fullName ?? undefined, onOpenDocument: () => setMainTab('document') };

    return (
        <div className="flex h-full w-full flex-col overflow-hidden text-slate-900 dark:text-slate-200">
          <div className="ticket-detail">
            <section className="ticket-detail-surface flex-1" aria-label="Percakapan">
            {/* ── Compact header: number, readonly bubbles, title, actions ── */}
            <TicketHeader
                ticket={ticket}
                notesAction={ticket.viewerAccess === 'handler' && user?.id ? <TicketNotesAction ticketId={ticket.id} userId={user.id} /> : undefined}
                onCancel={canAct && !isRequestTicket ? handleCancelTicket : undefined}
                isCancelling={cancelMutation.isPending}
                onResolve={canAct && !isRequestTicket ? handleResolveTicket : undefined}
                requestActions={requestFlow?.viewerRoleInFlow === 'ICT' && canEditRequest(requestFlow) ? <>
                    <button type="button" className="req-btn" onClick={() => setRequestAction({ kind: 'edit', ticketId: ticket.id })}>Ubah</button>
                    <button type="button" className="req-btn req-btn--primary" disabled={!isFinalStepPhase(requestFlow.phase)}
                        title={headerResolveTooltip(requestFlow.phase, { slotsOffered: hasOfferedSlots(requestFlow) })}
                        onClick={() => setRequestAction({ kind: 'resolve', ticketId: ticket.id })}>Resolved</button>
                </> : undefined}
                isResolving={isResolving}
                onForward={canAct ? () => setForwardOpen(true) : undefined}
                onExtendSla={canExtendSla ? () => setExtendSlaOpen(true) : undefined}
                onSetReminder={canAct ? () => setReminderOpen(true) : undefined}
                isSidebarOpen={isSidebarOpen || mainTab === 'details'}
                onToggleSidebar={handleToggleSidebar}
                flow={requestFlow ? {
                    kind: requestFlow.kind,
                    phase: requestFlow.phase,
                    phaseLabel: requestFlow.phaseLabel,
                    paused: ['appr_mgr', 'appr_gm', 'procure', 'delivery'].includes(requestFlow.phase),
                    phaseSince: requestFlow.phaseSince,
                    installScheduledAt: requestFlow.installScheduledAt,
                } : undefined}
                onDownloadPdf={requestFlow ? () => void downloadRequestPdf(ticket.id, requestFlow.documentVersion) : undefined}
                resolveOpen={resolveOpen}
                onResolveOpenChange={setResolveOpen}
                tabs={(
                    <DetailTabs
                        requestDocumentVersion={isRequestTicket ? requestFlow?.documentVersion ?? null : undefined}
                        value={mainTab}
                        onChange={setMainTab}
                        messageCount={countChatMessages(ticket.messages)}
                        pins={pinsWithAccess}
                        onJumpToPin={(pinId) => chatRef.current?.jumpToMessage(pinId)}
                        onUnpinPin={isChatLocked ? undefined : (pinId) => void pinActions.unpin(pinId).catch((err) => {
                            if (!isToastHandledByApi(err)) toast.error('Gagal melepas sematan pesan');
                        })}
                    />
                )}
            />

            {/* Mockup ticket-unify: only the next-step bar sits above the conversation; the cards live in the inspector. */}
            {isRequestTicket && <RequestFlowPanel slot="bar" {...requestPanelProps} externalAction={requestAction?.ticketId === ticket.id ? requestAction : null} />}

            {/* Critical Priority Banner Alert for Agents */}
            {ticket.priority === 'CRITICAL' && (
                <div className="shrink-0 bg-red-500/10 dark:bg-red-950/40 border-b border-red-500/30 px-5 py-3 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2 rounded-xl bg-red-500/20 text-red-600 dark:text-red-400 shrink-0 ring-1 ring-red-500/30 animate-pulse">
                            <AlertTriangle className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-600 text-white shadow-sm">
                                    CRITICAL PRIORITY TICKET
                                </span>
                                <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                                    Penanganan Darurat Diperlukan
                                </span>
                            </div>
                            <p className="text-xs text-slate-800 dark:text-slate-200 mt-1 font-medium leading-relaxed truncate md:whitespace-normal">
                                <span className="font-bold text-red-700 dark:text-red-400 mr-1.5">Alasan/Justifikasi Requester:</span>
                                {ticket.criticalReason || 'Tidak ada catatan justifikasi tambahan yang disertakan.'}
                            </p>
                        </div>
                    </div>
                </div>
            )}

                {/* Conversation / Activity / Mobile Details */}
                <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">

                    {/* Tab Content */}
                    <div className="flex-1 flex flex-col min-h-0 overflow-hidden" ref={chatSectionRef}>
                        {mainTab === 'chat' ? (
                            <TicketChat
                                ref={chatRef}
                                ticket={ticket}
                                isConnected={isConnected}
                                onSendMessage={handleSendMessage}
                                onImageClick={setLightboxImage}
                                typingUsers={typingUsers}
                                onTypingStart={() => sendTypingStart({ fullName: currentUser.fullName })}
                                onTypingStop={sendTypingStop}
                            />
                        ) : mainTab === 'document' && isRequestTicket ? (
                            <div className="chat-stream flex-1 overflow-y-auto custom-scrollbar p-4">
                                <RequestFlowPanel slot="document" {...requestPanelProps} />
                            </div>
                        ) : mainTab === 'details' ? (
                            <div className="chat-stream flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-4">
                                {isRequestTicket && <RequestFlowPanel slot="details" {...requestPanelProps} />}
                                <TicketSidebar
                                    ticket={ticket}
                                    agents={agents}
                                    slaConfigs={slaConfigs}
                                    attributes={attributes}
                                    onAssigneeChange={(v, reason) => handleFieldChange('assignee', v, reason)}
                                    onStatusChange={(v, note, files, extra) => handleFieldChange('status', v, note, files, extra)}
                                    onRescheduleVendorVisit={handleRescheduleVendorVisit}
                                    onRequestResolve={shouldInterceptResolve ? handleRequestResolve : undefined}
                                    onPriorityChange={(v) => handleFieldChange('priority', v)}
                                    onCategoryChange={(v) => handleFieldChange('category', v)}
                                    onDeviceChange={(v) => handleFieldChange('device', v)}
                                    onForward={canAct ? handleForwardTicket : undefined}
                                    onExtendSla={canExtendSla ? () => setExtendSlaOpen(true) : undefined}
                                    onSetReminder={canAct ? () => setReminderOpen(true) : undefined}
                                />
                            </div>
                        ) : (
                            <div className="chat-stream flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6">
                                <TicketHistory ticket={ticket} audience={isRequesterView ? 'requester' : 'staff'} />
                            </div>
                        )}
                    </div>
                </div>
            </section>

                {/* Desktop inspector panels (>= lg only) */}
                {isSidebarOpen && (
                    <aside className="ticket-detail-inspector hidden lg:flex custom-scrollbar" aria-label="Info tiket">
                        {isRequestTicket && <RequestFlowPanel slot="rail" {...requestPanelProps} />}
                        <TicketSidebar
                            ticket={ticket}
                            agents={agents}
                            slaConfigs={slaConfigs}
                            attributes={attributes}
                            onAssigneeChange={(v, reason) => handleFieldChange('assignee', v, reason)}
                            onStatusChange={(v, note, files, extra) => handleFieldChange('status', v, note, files, extra)}
                                    onRescheduleVendorVisit={handleRescheduleVendorVisit}
                            onRequestResolve={shouldInterceptResolve ? handleRequestResolve : undefined}
                            onPriorityChange={(v) => handleFieldChange('priority', v)}
                            onCategoryChange={(v) => handleFieldChange('category', v)}
                            onDeviceChange={(v) => handleFieldChange('device', v)}
                            onForward={canAct ? handleForwardTicket : undefined}
                            onExtendSla={canExtendSla ? () => setExtendSlaOpen(true) : undefined}
                            onSetReminder={canAct ? () => setReminderOpen(true) : undefined}
                        />
                    </aside>
                )}
          </div>

            {/* Lightbox for Images */}
            {lightboxImage && (
                <ImageLightbox
                    src={lightboxImage}
                    onClose={() => setLightboxImage(null)}
                />
            )}

            {/* PDF Preview Modal */}
            <PDFPreviewModal
                isOpen={pdfPreview.isOpen}
                onClose={pdfPreview.closePreview}
                pdfUrl={pdfPreview.previewConfig?.url || ''}
                filename={pdfPreview.previewConfig?.filename || ''}
                title={pdfPreview.previewConfig?.title || ''}
            />

            {/* Set Reminder Dialog */}
            <SetTicketReminderModal
                isOpen={reminderOpen}
                onClose={() => setReminderOpen(false)}
                ticketId={ticket.id}
                ticketNumber={ticket.ticketNumber}
                ticketTitle={ticket.title}
                assignedAgent={ticket.assignedTo ? {
                    id: ticket.assignedTo.id,
                    fullName: ticket.assignedTo.fullName,
                    email: ticket.assignedTo.email,
                } : null}
                onReminderCreated={() => {
                    queryClient.invalidateQueries({ queryKey: ['ticket', id] });
                }}
            />

            {/* Forward Dialog */}
            <TicketForwardDialog
                isOpen={forwardOpen}
                onClose={() => setForwardOpen(false)}
                ticket={{
                    id: ticket.id,
                    ticketNumber: ticket.ticketNumber,
                    title: ticket.title,
                    handlingTeam: ticket.handlingTeam,
                    siteId: ticket.siteId ?? ticket.site?.id ?? null,
                    site: ticket.site ?? null,
                }}
                onConfirm={async (targetTeam, reason, targetSiteId) => {
                    await handleForwardTicket(targetTeam, reason, targetSiteId);
                    setForwardOpen(false);
                }}
            />

            {/* Extend SLA Modal */}
            {canExtendSla && (
                <ExtendSlaModal
                    isOpen={extendSlaOpen}
                    onClose={() => setExtendSlaOpen(false)}
                    ticket={{
                        id: ticket.id,
                        ticketNumber: ticket.ticketNumber,
                        title: ticket.title,
                        slaTarget: ticket.slaTarget,
                        status: ticket.status,
                        slaRemainingMinutes: ticket.slaRemainingMinutes,
                        priority: ticket.priority,
                    }}
                    onConfirm={handleExtendSla}
                    isLoading={extendSlaMutation.isPending}
                />
            )}

            {/* PIC takeover confirmation when starting a ticket handled by another agent */}
            {statusTakeover.dialogProps && <ReassignConfirmDialog {...statusTakeover.dialogProps} />}

            {/* KB suggestion popup after visiting a fresh ticket */}
            <KbSuggestionDialog
                isOpen={suggestionsOpen}
                onClose={() => setSuggestionsOpen(false)}
                ticketId={id || ''}
                basePath="/kb"
            />
        </div>
    );
};

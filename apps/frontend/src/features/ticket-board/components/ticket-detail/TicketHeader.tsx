import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useHeaderOverflow } from './useHeaderOverflow';
import { ExternalSourceBadge } from '@/components/ui/ExternalSourceBadge';
import { cn } from '@/lib/utils';
import {
    ChevronLeft,
    CheckCircle2,
    XCircle,
    Clock,
    AlertCircle,
    Pause,
    CircleDashed,
    Hourglass,
    MessageSquare,
    Copy,
    Check,
    PanelRightOpen,
    PanelRightClose,
    ArrowRight,
    Ellipsis,
    Forward,
    Download,
    Pencil,
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { TicketDetail } from './types';
import { STATUS_CONFIG, isTerminalStatus } from './constants';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { formatSlaTarget, formatSlaTargetFull } from '@/lib/utils/slaDuration';
import { PriorityPill, StatusPill } from './TicketPropertyRows';
import { useTicketHold } from './useTicketHold';
import { RequestTypeTag } from '../request-flow/RequestTypeTag';
import type { RequestKind } from '../request-flow/requestKind';
import { describeNonSlaStage, isNonSlaTicket } from '../../utils/nonSlaTicket';
import { formatDateTimeID } from '@/lib/utils/dateFormat';
import { formatSlaTime, offHoursLabel, slaCountdown, useSlaClock } from '@/lib/slaCountdown';
import { ResolveTicketModal } from './ResolveTicketModal';
import { CancelReasonNote, CancelTicketDialog, formatCancelReason, type CancelTicketPayload } from './CancelTicketDialog';
import { HeaderPinButton, HeaderPinPopover } from './HeaderPinButton';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

interface TicketHeaderProps {
    ticket: TicketDetail & {
        slaStartedAt?: string;
        firstResponseAt?: string;
        firstResponseTarget?: string;
        isFirstResponseBreached?: boolean;
        targetResolutionDate?: string;
    };
    onCancel?: (payload: CancelTicketPayload) => Promise<unknown> | void;
    isCancelling?: boolean;
    onResolve?: (resolutionNote?: string, files?: File[]) => Promise<void> | void;
    isResolving?: boolean;
    onForward?: () => void;
    onExtendSla?: () => void;
    onSetReminder?: () => void;
    isSidebarOpen?: boolean;
    onToggleSidebar?: () => void;
    /** Percakapan / Aktivitas switch, rendered as the header's last row (mockup .convo-head .seg). */
    tabs?: React.ReactNode;
    notesAction?: React.ReactNode;
    requestActions?: React.ReactNode;
    /** Optional controlled open state for ResolveTicketModal (e.g. opened via keyboard shortcut). */
    resolveOpen?: boolean;
    onResolveOpenChange?: (open: boolean) => void;
    /** Set on a Hardware / E-Form ticket: one phase chip replaces the status, and Teruskan / Selesaikan go away. */
    flow?: { kind: RequestKind; phase: string; phaseLabel: string; administrativeClosureReason?: string; paused: boolean; phaseSince?: string | null; installScheduledAt?: string | null; installScheduleMissed?: boolean };
    /** The "Unduh dokumen PDF" item of a request ticket's menu. */
    onDownloadPdf?: () => void;
    /** Opens request editing when the header collapses secondary action buttons. */
    onEditRequest?: () => void;
    /** Compact header mode when the chat stream is scrolled down. */
    isCompact?: boolean;
    /** Live socket connection state shown inside the ordinary-ticket pin popover. */
    isConnected?: boolean;
    /** Scrolls the conversation back to the opening report from the header pin popover. */
    onJumpToRoot?: () => void;
}

type SlaState = 'none' | 'normal' | 'paused' | 'overdue' | 'warning';
const SLA_TONES: Record<SlaState, TicketPillTone> = { none: 'neutral', normal: 'blue', paused: 'amber', overdue: 'red', warning: 'amber' };
const SLA_ICONS: Record<SlaState, React.ElementType> = { none: Clock, normal: Clock, paused: Pause, overdue: AlertCircle, warning: Clock };


export const TicketHeader: React.FC<TicketHeaderProps> = ({
    ticket,
    onCancel,
    isCancelling = false,
    onResolve,
    isResolving = false,
    onForward,
    onToggleSidebar,
    isSidebarOpen = true,
    tabs,
    notesAction,
    requestActions,
    resolveOpen,
    onResolveOpenChange,
    flow,
    onDownloadPdf,
    onEditRequest,
    isCompact = false,
    isConnected,
    onJumpToRoot,
}) => {
    const navigate = useNavigate();
    const location = useLocation();
    const headerRef = useRef<HTMLElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    useHeaderOverflow(headerRef, rowRef);
    const [copied, setCopied] = useState(false);
    const [pinOpen, setPinOpen] = useState(false);
    const hold = useTicketHold(ticket);
    const [showCancelConfirm, setShowCancelConfirm] = useState(false);
    const [internalResolveOpen, setInternalResolveOpen] = useState(false);
    const isResolveControlled = resolveOpen !== undefined;
    const showResolveConfirm = isResolveControlled ? resolveOpen : internalResolveOpen;
    const setShowResolveConfirm = useCallback((next: boolean) => {
        if (!isResolveControlled) {
            setInternalResolveOpen(next);
        }
        onResolveOpenChange?.(next);
    }, [isResolveControlled, onResolveOpenChange]);
    const [currentTime, setCurrentTime] = useState<Date>(new Date());

    // Update current time every minute for live SLA updates
    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 60000);
        return () => clearInterval(timer);
    }, []);

    // Determine target back navigation from history state, query params, or queue fallback
    const targetInfo = useMemo(() => {
        // 1. Prioritize location.state?.from (user navigated from list/kanban)
        const stateFrom = (location.state as { from?: unknown } | null)?.from;
        if (typeof stateFrom === 'string' && stateFrom.startsWith('/')) {
            const rawPath = stateFrom.split('?')[0];
            let label = 'Kembali ke Daftar Tiket';
            if (rawPath === '/kanban') {
                label = 'Kembali ke Kanban';
            } else if (rawPath === '/tickets/oracle-k2') {
                label = 'Kembali ke Oracle K2';
            } else if (rawPath === '/tickets/web-developer') {
                label = 'Kembali ke Web Developer';
            } else if (rawPath === '/tickets/mobile-developer') {
                label = 'Kembali ke Mobile Developer';
            } else if (rawPath.startsWith('/manager/tickets')) {
                label = 'Kembali ke Tiket Manager';
            } else if (rawPath.startsWith('/hardware-requests')) {
                label = 'Kembali ke Hardware Request';
            } else if (rawPath === '/client/my-tickets') {
                label = 'Kembali ke Tiket Saya';
            } else if (rawPath.startsWith('/tickets/queue/')) {
                label = 'Kembali ke Antrian';
            } else if (rawPath === '/dashboard' || rawPath === '/manager/dashboard') {
                label = 'Kembali ke Dashboard';
            }
            return { path: stateFrom, label };
        }

        // 2. Query param ?from= (if provided in URL)
        const params = new URLSearchParams(location.search);
        const from = params.get('from');

        if (from === 'my-tickets') {
            return { path: '/client/my-tickets', label: 'Kembali ke Tiket Saya' };
        }
        if (from === 'kanban') {
            return { path: '/kanban', label: 'Kembali ke Kanban' };
        }
        if (from === 'oracle') {
            return { path: '/tickets/oracle-k2', label: 'Kembali ke Oracle K2' };
        }
        if (from === 'web-dev' || from === 'web-developer') {
            return { path: '/tickets/web-developer', label: 'Kembali ke Web Developer' };
        }
        if (from === 'mobile-dev' || from === 'mobile-developer') {
            return { path: '/tickets/mobile-developer', label: 'Kembali ke Mobile Developer' };
        }

        // 3. Fallback based on ticket handling team
        if (ticket.handlingTeam === 'ORACLE_DEV') {
            return { path: '/tickets/oracle-k2', label: 'Kembali ke Oracle K2' };
        }
        if (ticket.handlingTeam === 'WEB_DEV') {
            return { path: '/tickets/web-developer', label: 'Kembali ke Web Developer' };
        }
        if (ticket.handlingTeam === 'MOBILE_DEV') {
            return { path: '/tickets/mobile-developer', label: 'Kembali ke Mobile Developer' };
        }

        // 4. Default fallback: all regular tickets (including Hardware, Software, Network) go to Ticket List
        return { path: '/tickets/list', label: 'Kembali ke Daftar Tiket' };
    }, [location.state, location.search, ticket.handlingTeam]);

    const handleBack = () => {
        if (targetInfo.path) {
            navigate(targetInfo.path);
        } else if (window.history.length > 1) {
            navigate(-1);
        } else {
            navigate('/tickets/list');
        }
    };

    const handleCopyNumber = () => {
        const textToCopy = ticket.ticketNumber || ticket.id;
        navigator.clipboard.writeText(textToCopy);
        setCopied(true);
        toast.success(`Nomor tiket #${textToCopy} disalin`);
        setTimeout(() => setCopied(false), 2000);
    };

    const confirmCancel = async (payload: CancelTicketPayload) => {
        if (!onCancel) return;
        await onCancel(payload);
        setShowCancelConfirm(false);
    };

    const handleConfirmResolve = async (resolutionNote?: string, files?: File[]) => {
        if (onResolve) {
            await onResolve(resolutionNote, files);
            setShowResolveConfirm(false);
        }
    };

    const isTerminal = isTerminalStatus(ticket.status);
    const nonSla = isNonSlaTicket(ticket) || Boolean(flow);
    const canCancel = !isTerminal && Boolean(onCancel);
    // A request ticket moves through its own steps (next-step bar): no hand-forwarding or resolving from the header.
    const canForward = !isTerminal && Boolean(onForward) && !flow;
    const canResolve = !isTerminal && Boolean(onResolve) && !flow;
    const ticketNumber = ticket.ticketNumber || ticket.id.split('-')[0];
    const isResolved = ticket.status === 'RESOLVED' || ticket.status === 'CLOSED';
    const slaTargetDate = nonSla ? undefined : (ticket.slaTarget || ticket.targetResolutionDate);
    const slaClock = useSlaClock();

    const nonSlaStage = useMemo(() => {
        if (!nonSla) return null;
        return describeNonSlaStage({
            ...ticket,
            requestKind: flow?.kind ?? ticket.requestKind,
            flowPhase: flow?.phase ?? ticket.flowPhase,
            flowPhaseLabel: flow?.phaseLabel ?? ticket.flowPhaseLabel,
            administrativeClosureReason: flow?.administrativeClosureReason ?? ticket.administrativeClosureReason,
            flowPhaseSince: flow?.phaseSince ?? ticket.flowPhaseSince,
            installScheduledAt: flow?.installScheduledAt ?? ticket.installScheduledAt,
            installScheduleMissed: flow?.installScheduleMissed ?? ticket.installScheduleMissed,
        }, currentTime);
    }, [nonSla, ticket, flow, currentTime]);

    // Calculate SLA
    const { resolutionTime, slaStatus, slaTooltip } = useMemo(() => {
        if (!slaTargetDate) {
            return {
                resolutionTime: 'Tanpa SLA',
                slaTooltip: 'Tiket ini tidak memiliki batas waktu target SLA',
                slaStatus: 'none' as const,
            };
        }

        if (isTerminal) {
            return {
                resolutionTime: isResolved ? (STATUS_CONFIG[ticket.status]?.label ?? 'Resolved') : 'Cancelled',
                slaTooltip: isResolved ? 'Tiket telah selesai diselesaikan' : 'Tiket telah dibatalkan',
                slaStatus: 'normal' as const,
            };
        }

        if (ticket.status === 'WAITING_VENDOR' || ticket.status === 'PENDING') {
            const left = ticket.slaRemainingMinutes != null ? formatSlaTime(ticket.slaRemainingMinutes * 60_000, slaClock, ticket.priority) : null;
            const vendor = ticket.vendorVisitAt ? ` Janji vendor: ${formatSlaTargetFull(new Date(ticket.vendorVisitAt))}.` : '';
            return {
                resolutionTime: left ? `SLA dijeda · sisa ${left}` : 'SLA dijeda',
                slaTooltip: `${ticket.vendorNote ? `${ticket.vendorNote}. ` : ''}Target SLA ditunda sementara.${vendor}`,
                slaStatus: 'paused' as const,
            };
        }

        const countdown = slaCountdown(slaTargetDate, currentTime, ticket.priority, slaClock);
        const diffMs = countdown.remainingMs;
        const formatTimeRemaining = (ms: number) => formatSlaTime(ms, slaClock, ticket.priority);
        const due = formatSlaTarget(new Date(slaTargetDate), currentTime);

        if (countdown.offHours) {
            return {
                resolutionTime: `${due} · sisa ${formatTimeRemaining(diffMs)}`,
                slaTooltip: `${offHoursLabel(countdown, currentTime, slaClock)}. Target: ${formatDateTimeID(slaTargetDate)}`,
                slaStatus: 'paused' as const,
            };
        }

        if (diffMs <= 0) {
            return {
                resolutionTime: `${due} · lewat ${formatTimeRemaining(diffMs)}`,
                slaTooltip: `SLA telah lewat ${formatTimeRemaining(diffMs)} (Target: ${formatSlaTargetFull(new Date(slaTargetDate))})`,
                slaStatus: 'overdue' as const,
            };
        }

        const remainingStr = formatTimeRemaining(diffMs);

        // Warning if less than 4 hours remaining
        if (diffMs < 4 * 60 * 60 * 1000) {
            return {
                resolutionTime: `${due} · sisa ${remainingStr}`,
                slaTooltip: `Sisa waktu target SLA: ${remainingStr} (Target: ${formatSlaTargetFull(new Date(slaTargetDate))})`,
                slaStatus: 'warning' as const,
            };
        }

        return {
            resolutionTime: `${due} · sisa ${remainingStr}`,
            slaTooltip: `Sisa waktu target SLA: ${remainingStr} (Target: ${formatSlaTargetFull(new Date(slaTargetDate))})`,
            slaStatus: 'normal' as const,
        };
    }, [slaTargetDate, ticket.status, ticket.priority, ticket.slaRemainingMinutes, ticket.vendorNote, ticket.vendorVisitAt, isTerminal, isResolved, currentTime, slaClock]);

    // First Response Metric (hidden for non-SLA Hardware/E-Form tickets)
    const firstResponse = useMemo(() => {
        if (nonSla) return null;
        if (!ticket.firstResponseTarget && !ticket.firstResponseAt) return null;

        if (ticket.firstResponseAt) {
            return {
                text: 'Responded',
                tooltip: `Respon pertama telah dikirim pada ${formatDateTimeID(ticket.firstResponseAt)}`,
                tone: 'green' as TicketPillTone,
                isBreached: ticket.isFirstResponseBreached || false,
            };
        }

        if (isTerminal) return null;

        if (!ticket.firstResponseTarget) return null;

        const countdown = slaCountdown(ticket.firstResponseTarget, currentTime, ticket.priority, slaClock);
        const diffMs = countdown.remainingMs;

        if (diffMs <= 0) {
            return {
                text: 'Resp Overdue',
                tooltip: `Target respon pertama telah terlewat (Target: ${formatDateTimeID(ticket.firstResponseTarget)})`,
                tone: 'red' as TicketPillTone,
                isBreached: true,
            };
        }

        const remainingStr = formatSlaTime(diffMs, slaClock, ticket.priority);
        const offHours = countdown.offHours ? ` — ${offHoursLabel(countdown, currentTime, slaClock)}` : '';
        return {
            text: `Resp: ${remainingStr}`,
            tooltip: `Sisa waktu respon pertama: ${remainingStr} (Target: ${formatDateTimeID(ticket.firstResponseTarget)})${offHours}`,
            tone: 'amber' as TicketPillTone,
            isBreached: false,
        };
    }, [nonSla, ticket.priority, slaClock, ticket.firstResponseTarget, ticket.firstResponseAt, ticket.isFirstResponseBreached, isTerminal, currentTime]);

    const slaTone: TicketPillTone = isTerminal
        ? (isResolved ? 'green' : 'neutral')
        : SLA_TONES[slaStatus];
    const SlaIcon = isTerminal && isResolved ? CheckCircle2 : SLA_ICONS[slaStatus];

    const mergedParentTicketNumber = useMemo(() => {
        if (!ticket.description) return null;
        const match = ticket.description.match(/\[MERGED INTO #([^\]]+)\]/);
        return match ? match[1] : null;
    }, [ticket.description]);

    return (
        <>
            {mergedParentTicketNumber && (
                <div className="mx-3.5 sm:mx-6 mt-3 p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800/80 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200 shadow-2xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0 animate-pulse" />
                        <span className="truncate text-xs">
                            <strong>Tiket ini telah digabungkan</strong> ke Tiket Utama <span className="font-mono font-bold text-amber-950 dark:text-amber-100">#{mergedParentTicketNumber}</span>.
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => navigate(`/tickets/browse?search=${mergedParentTicketNumber}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 shadow-2xs transition-all active:scale-[0.98] shrink-0 cursor-pointer"
                    >
                        <span>Buka Tiket Utama</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            <header ref={headerRef} data-ovf="0" className={cn('ticket-detail-head ah', isCompact && 'is-compact')}>
                <div ref={rowRef} className="ah-row">
                    <button
                        type="button"
                        onClick={handleBack}
                        className="ticket-detail-back"
                        title={targetInfo.label}
                        aria-label={targetInfo.label}
                    >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        onClick={handleCopyNumber}
                        className="ticket-id-pill"
                        title="Salin nomor tiket"
                        aria-label={`Salin nomor tiket #${ticketNumber}`}
                    >
                        <span>#{ticketNumber}</span>
                        {copied ? <Check className="text-emerald-600" aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    </button>
                    <h1 className="ticket-detail-title ah-title" title={ticket.title}>{ticket.title}</h1>
                    {flow && <RequestTypeTag kind={flow.kind} size="lg" />}
                    {flow
                        ? (
                            <span
                                className={`req-phase-chip td-status-chip req-phase-chip--${flow.kind === 'HARDWARE' ? 'hw' : 'ef'}`}
                                title={flow.administrativeClosureReason ? `${flow.phaseLabel}: ${flow.administrativeClosureReason}` : flow.phaseLabel}
                            >
                                <span className="dot shrink-0" aria-hidden="true" /><span className="truncate">{flow.phaseLabel}</span>
                            </span>
                        )
                        : <span className="td-status-chip"><StatusPill status={ticket.status} hold={hold} cancelReason={formatCancelReason(ticket)} /></span>}
                    {nonSlaStage ? (
                        <TicketPill tone="neutral" title={nonSlaStage.tooltip} className="td-secondary-pill">
                            {nonSlaStage.isLong
                                ? <Hourglass className="h-3 w-3 shrink-0" aria-hidden="true" />
                                : <CircleDashed className="h-3 w-3 shrink-0" aria-hidden="true" />}
                            <span className="tabular-nums">{nonSlaStage.chipText}</span>
                        </TicketPill>
                    ) : (
                        <TicketPill tone={slaTone} title={slaTooltip} className="td-secondary-pill">
                            <SlaIcon className={cn('h-3 w-3 shrink-0', slaStatus === 'overdue' && 'animate-pulse')} aria-hidden="true" />
                            <span className="tabular-nums">{resolutionTime}</span>
                        </TicketPill>
                    )}
                    {firstResponse && (
                        <TicketPill tone={firstResponse.tone} title={firstResponse.tooltip} className="td-secondary-pill">
                            <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="tabular-nums">{firstResponse.text}</span>
                        </TicketPill>
                    )}
                    <span className="td-secondary-pill">
                        <PriorityPill priority={ticket.priority} short />
                    </span>
                    <span className="td-secondary-pill">
                        <ExternalSourceBadge source={ticket.source} externalSource={ticket.externalSource} />
                    </span>
                    <span className="td-spacer" />
                    {tabs && <div className="ah-tabs">{tabs}</div>}
                    {!nonSla && <HeaderPinButton open={pinOpen} onToggle={() => setPinOpen(o => !o)} />}
                    <div className="td-acts">
                        {canCancel && (
                            <Button variant="danger" className="td-act-wide" onClick={() => setShowCancelConfirm(true)} disabled={isCancelling}
                                title="Batalkan tiket ini">
                                <XCircle aria-hidden="true" /><span>Batalkan</span>
                            </Button>
                        )}
                        {canForward && (
                            <Button variant="soft" className="td-act-wide ticket-action-forward" onClick={onForward} title="Teruskan ke tim atau site lain">
                                <Forward aria-hidden="true" /><span>Teruskan</span>
                            </Button>
                        )}
                        {(canCancel || canForward || onEditRequest || onToggleSidebar || (flow && onDownloadPdf)) && (
                            <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="subtle" size="icon" className="td-act-more" aria-label="Aksi lainnya" title="Aksi lainnya">
                                        <Ellipsis aria-hidden="true" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" variant="compact" className="ticket-action-menu" aria-label="Aksi lainnya">
                                    {onEditRequest && <DropdownMenuItem onSelect={onEditRequest}><Pencil />Ubah permintaan</DropdownMenuItem>}
                                    {canForward && <DropdownMenuItem className="ticket-action-forward-menu" onSelect={() => onForward?.()}><Forward />Teruskan ke tim / site lain</DropdownMenuItem>}
                                    <DropdownMenuItem onSelect={handleCopyNumber}><Copy />Salin nomor tiket</DropdownMenuItem>
                                    {flow && onDownloadPdf && <DropdownMenuItem onSelect={onDownloadPdf}><Download />Unduh dokumen PDF</DropdownMenuItem>}
                                    {onToggleSidebar && <DropdownMenuItem onSelect={onToggleSidebar}><PanelRightOpen />Properti tiket</DropdownMenuItem>}
                                    {canCancel && (
                                        <DropdownMenuItem variant="destructive" onSelect={() => setShowCancelConfirm(true)}>
                                            <XCircle />Batalkan tiket
                                        </DropdownMenuItem>
                                    )}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                        {(canCancel || canForward) && canResolve && <span className="td-act-sep" aria-hidden="true" />}
                        {canResolve && (
                            <Button variant="primary" className="ticket-action-complete" onClick={() => setShowResolveConfirm(true)} title="Selesaikan dengan catatan solusi">
                                <CheckCircle2 aria-hidden="true" /><span>Selesaikan</span>
                            </Button>
                        )}
                        {requestActions}
                        {notesAction}
                        {onToggleSidebar && (
                            <Button
                                variant="subtle"
                                size="icon"
                                className="td-act-panel"
                                onClick={onToggleSidebar}
                                aria-pressed={isSidebarOpen}
                                title={isSidebarOpen ? 'Sembunyikan properti' : 'Tampilkan properti'}
                                aria-label={isSidebarOpen ? 'Sembunyikan properti' : 'Tampilkan properti'}
                            >
                                {isSidebarOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
                            </Button>
                        )}
                    </div>
                </div>
                <CancelReasonNote ticket={ticket} />
                {!nonSla && (
                    <HeaderPinPopover
                        open={pinOpen}
                        requesterName={ticket.user?.fullName ?? 'Pemohon'}
                        description={ticket.description}
                        createdAt={ticket.createdAt}
                        device={ticket.device}
                        isConnected={isConnected}
                        onJumpToRoot={onJumpToRoot}
                        onClose={() => setPinOpen(false)}
                    />
                )}
            </header>

            <CancelTicketDialog
                isOpen={showCancelConfirm}
                ticket={{ id: ticket.id, ticketNumber, title: ticket.title }}
                onConfirm={confirmCancel}
                onClose={() => setShowCancelConfirm(false)}
                isLoading={isCancelling}
            />

            {/* Resolve Confirmation Modal with Explanation and Proof Attachments */}
            <ResolveTicketModal
                isOpen={showResolveConfirm}
                ticket={{
                    id: ticket.id,
                    ticketNumber: ticket.ticketNumber,
                    title: ticket.title,
                }}
                onConfirm={(note, files) => handleConfirmResolve(note, files)}
                onClose={() => setShowResolveConfirm(false)}
                isLoading={isResolving}
            />
        </>
    );
};

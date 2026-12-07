import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useHeaderOverflow } from '../../ticket-board/components/ticket-detail/useHeaderOverflow';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronLeft, CircleDashed, Clock, Copy, Ellipsis, Hourglass, PanelRightClose, PanelRightOpen, Pause, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { formatSlaTime, offHoursLabel, slaCountdown, useSlaClock } from '@/lib/slaCountdown';
import { formatSlaTarget, formatSlaTargetFull } from '@/lib/utils/slaDuration';
import type { TicketDetail } from '../../ticket-board/components/ticket-detail/types';
import { isTerminalStatus } from '../../ticket-board/components/ticket-detail/constants';
import { RequestTypeTag } from '../../ticket-board/components/request-flow/RequestTypeTag';
import type { RequestKind } from '../../ticket-board/components/request-flow/requestKind';
import { describeNonSlaStage, isNonSlaTicket } from '../../ticket-board/utils/nonSlaTicket';
import { PriorityPill, StatusPill } from '../../ticket-board/components/ticket-detail/TicketPropertyRows';
import { CancelReasonNote, formatCancelReason } from '../../ticket-board/components/ticket-detail/CancelTicketDialog';
import { HeaderPinButton, HeaderPinPopover } from '../../ticket-board/components/ticket-detail/HeaderPinButton';
import { SelfResolveButton } from './resolution/SelfResolveButton';
import { useTicketHold, type TicketHold } from '../../ticket-board/components/ticket-detail/useTicketHold';

/** SLA countdown recomputed every minute */
const SLA_TICK_MS = 60_000;
const WARNING_MS = 4 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60_000;

type SlaState = 'ok' | 'warning' | 'overdue' | 'resolved' | 'paused' | 'none';
const SLA_TONES: Record<SlaState, TicketPillTone> = { ok: 'blue', warning: 'amber', overdue: 'red', resolved: 'green', paused: 'amber', none: 'neutral' };
const SLA_ICONS: Record<SlaState, React.ElementType> = { ok: Clock, warning: Clock, overdue: AlertTriangle, resolved: CheckCircle2, paused: Pause, none: Clock };

/** Requester-facing SLA label. WAITING_VENDOR is paused: remaining business time only, never a target date. */
const useRequesterSla = (ticket: TicketDetail, hold: TicketHold | null) => {
    const slaClock = useSlaClock();
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const interval = setInterval(() => setNow(new Date()), SLA_TICK_MS);
        return () => clearInterval(interval);
    }, []);

    return useMemo((): { state: SlaState; label: string; tooltip?: string } => {
        if (isTerminalStatus(ticket.status)) return { state: 'resolved', label: 'Selesai' };
        if (ticket.status === 'WAITING_VENDOR') {
            // The status pill already says what the ticket waits on; this pill only says the clock is stopped.
            if (hold) return { state: 'paused', label: 'SLA dijeda', tooltip: `${hold.code} · ${hold.detail}` };
            const left = ticket.slaRemainingMinutes != null ? `Dijeda · sisa ${formatSlaTime(ticket.slaRemainingMinutes * MS_PER_MINUTE, slaClock, ticket.priority)}` : 'Dijeda';
            const visit = ticket.vendorVisitAt ? `Janji vendor: ${formatSlaTargetFull(new Date(ticket.vendorVisitAt))}` : null;
            return {
                state: 'paused',
                label: 'SLA dijeda',
                tooltip: [ticket.vendorNote, visit, left].filter(Boolean).join('\n'),
            };
        }
        if (!ticket.slaTarget) return { state: 'none', label: 'Tanpa SLA' };
        const countdown = slaCountdown(ticket.slaTarget, now, ticket.priority, slaClock);
        const diff = countdown.remainingMs;
        const left = formatSlaTime(diff, slaClock, ticket.priority);
        const due = formatSlaTarget(new Date(ticket.slaTarget), now);
        const full = `Target: ${formatSlaTargetFull(new Date(ticket.slaTarget))}`;
        if (countdown.offHours) {
            return { state: 'paused', label: `${due} · sisa ${left}`, tooltip: `${full}\n${offHoursLabel(countdown, now, slaClock)}` };
        }
        if (diff <= 0) return { state: 'overdue', label: `${due} · lewat ${left}`, tooltip: full };
        return { state: diff < WARNING_MS ? 'warning' : 'ok', label: `${due} · sisa ${left}`, tooltip: full };
    }, [ticket.status, ticket.slaTarget, ticket.priority, ticket.slaRemainingMinutes, ticket.vendorNote, ticket.vendorVisitAt, now, slaClock, hold]);
};

interface ClientTicketHeaderProps {
    ticket: TicketDetail;
    onCancel: () => void;
    isSidebarOpen: boolean;
    onToggleSidebar: () => void;
    /** Requester may close their own open ticket ("Tandai Selesai"). */
    canSelfResolve?: boolean;
    /** Only the ticket owner may cancel (backend rejects other USER viewers: ticket-update.service cancelTicket). */
    canCancel?: boolean;
    /** Percakapan / Aktivitas switch rendered as the header's last row. */
    tabs?: React.ReactNode;
    /** Set on a Hardware / E-Form ticket: the type tag and one phase chip replace the status pill. */
    flow?: { kind: RequestKind; phase?: string; phaseLabel: string; administrativeClosureReason?: string; phaseSince?: string | null; installScheduledAt?: string | null; installScheduleMissed?: boolean };
    /** Compact header mode when the chat stream is scrolled down. */
    isCompact?: boolean;
    /** Live socket connection state shown inside the ordinary-ticket pin popover. */
    isConnected?: boolean;
    /** Scrolls the conversation back to the opening report from the header pin popover. */
    onJumpToRoot?: () => void;
}

const MergedNotice: React.FC<{ parentNumber: string }> = ({ parentNumber }) => {
    const navigate = useNavigate();
    return (
        <div className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200">
            <span className="min-w-0 truncate">
                <strong>Tiket ini telah digabungkan</strong> ke Tiket Utama <span className="font-mono font-bold text-amber-950 dark:text-amber-100">#{parentNumber}</span>. Anda kini tergabung dalam diskusi tiket utama.
            </span>
            <button
                type="button"
                onClick={() => navigate(`/client/my-tickets?search=${encodeURIComponent(parentNumber)}`)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-amber-800"
            >
                <span>Buka Tiket Utama</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
        </div>
    );
};

export const ClientTicketHeader: React.FC<ClientTicketHeaderProps> = ({ ticket, onCancel, isSidebarOpen, onToggleSidebar, canSelfResolve = false, canCancel = false, tabs, flow, isCompact = false, isConnected, onJumpToRoot }) => {
    const navigate = useNavigate();
    const location = useLocation();
    const headerRef = useRef<HTMLElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    useHeaderOverflow(headerRef, rowRef);
    const [copied, setCopied] = useState(false);
    const [pinOpen, setPinOpen] = useState(false);
    const hold = useTicketHold(ticket);
    const sla = useRequesterSla(ticket, hold);
    const SlaIcon = SLA_ICONS[sla.state];
    const nonSla = isNonSlaTicket(ticket) || Boolean(flow);
    const nonSlaStage = useMemo(
        () => nonSla ? describeNonSlaStage({
            ...ticket,
            requestKind: flow?.kind ?? ticket.requestKind,
            flowPhase: flow?.phase ?? ticket.flowPhase,
            flowPhaseLabel: flow?.phaseLabel ?? ticket.flowPhaseLabel,
            administrativeClosureReason: flow?.administrativeClosureReason ?? ticket.administrativeClosureReason,
            flowPhaseSince: flow?.phaseSince ?? ticket.flowPhaseSince,
            installScheduledAt: flow?.installScheduledAt ?? ticket.installScheduledAt,
            installScheduleMissed: flow?.installScheduleMissed ?? ticket.installScheduleMissed,
        }) : null,
        [nonSla, ticket, flow],
    );

    const isTerminal = isTerminalStatus(ticket.status);
    const showSelfResolve = canSelfResolve && !isTerminal;
    const showCancel = canCancel && !isTerminal;
    const ticketNumber = ticket.ticketNumber || ticket.id.split('-')[0];
    const mergedParent = useMemo(() => ticket.description?.match(/\[MERGED INTO #([^\]]+)\]/)?.[1] ?? null, [ticket.description]);

    const handleBack = () => {
        if (location.state?.from) navigate(location.state.from);
        else if (window.history.length > 1) navigate(-1);
        else navigate('/client/my-tickets');
    };

    const handleCopyNumber = () => {
        const num = ticket.ticketNumber || ticket.id;
        navigator.clipboard.writeText(num);
        setCopied(true);
        toast.success(`Nomor tiket #${num} disalin`);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <>
            {mergedParent && <MergedNotice parentNumber={mergedParent} />}
            <header ref={headerRef} data-ovf="0" className={cn('ticket-detail-head ah', isCompact && 'is-compact')}>
                <div ref={rowRef} className="ah-row">
                    <button type="button" onClick={handleBack} className="ticket-detail-back" title="Kembali ke daftar" aria-label="Kembali ke daftar">
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={handleCopyNumber} className="ticket-id-pill" title="Salin nomor tiket"
                        aria-label={`Salin nomor tiket #${ticketNumber}`}>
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
                        <TicketPill tone={SLA_TONES[sla.state]} title={sla.tooltip} className="td-secondary-pill">
                            <SlaIcon className={cn('h-3 w-3 shrink-0', sla.state === 'overdue' && 'animate-pulse')} aria-hidden="true" />
                            <span className="tabular-nums">{sla.label}</span>
                        </TicketPill>
                    )}
                    <span className="td-secondary-pill">
                        <PriorityPill priority={ticket.priority} short />
                    </span>
                    <span className="td-spacer" />
                    {tabs && <div className="ah-tabs">{tabs}</div>}
                    {!nonSla && <HeaderPinButton open={pinOpen} onToggle={() => setPinOpen(o => !o)} />}
                    <div className="td-acts">
                        {!isTerminal && showCancel && (
                            <Button variant="danger" className="td-act-wide" onClick={onCancel} title="Batalkan tiket ini">
                                <XCircle aria-hidden="true" /><span>Batalkan</span>
                            </Button>
                        )}
                        <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                                <Button variant="subtle" size="icon" className="td-act-more" aria-label="Aksi lainnya" title="Aksi lainnya">
                                    <Ellipsis aria-hidden="true" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" variant="compact" className="ticket-action-menu" aria-label="Aksi lainnya">
                                <DropdownMenuItem onSelect={handleCopyNumber}><Copy />Salin nomor tiket</DropdownMenuItem>
                                <DropdownMenuItem onSelect={onToggleSidebar}><PanelRightOpen />Properti tiket</DropdownMenuItem>
                                {!isTerminal && showCancel && <DropdownMenuItem variant="destructive" onSelect={onCancel}><XCircle />Batalkan tiket</DropdownMenuItem>}
                            </DropdownMenuContent>
                        </DropdownMenu>
                        {!isTerminal && showSelfResolve && <span className="td-act-sep" aria-hidden="true" />}
                        {showSelfResolve && <SelfResolveButton ticketId={ticket.id} ticketNumber={ticketNumber} />}
                        <Button
                            variant="subtle"
                            size="icon"
                            className="td-act-panel hidden lg:inline-flex"
                            onClick={onToggleSidebar}
                            aria-pressed={isSidebarOpen}
                            title={isSidebarOpen ? 'Sembunyikan properti' : 'Tampilkan properti'}
                            aria-label={isSidebarOpen ? 'Sembunyikan properti' : 'Tampilkan properti'}
                        >
                            {isSidebarOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
                        </Button>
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
        </>
    );
};

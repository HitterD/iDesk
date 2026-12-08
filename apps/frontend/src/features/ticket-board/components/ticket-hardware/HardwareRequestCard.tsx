import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowUpRight, Bell, CalendarCheck, CalendarClock, CheckCircle2, ChevronDown, ChevronUp, CircleSlash, Cpu, MessageSquareWarning, PackageCheck,
    PenLine, RotateCcw, ShieldCheck, ThumbsUp, Wrench, XCircle,
} from 'lucide-react';
import {
    phaseLineText,
    SIGNATURE_SOURCE_LABEL,
    TICKET_MOVE_TEXT,
    type LinkedTicketMove,
    type PhaseLineMeta,
    type TicketSignatureSource,
} from '../ticket-detail/ActivityEvent';
import { Button } from '@/components/ui/button';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { cn } from '@/lib/utils';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import {
    FLOW_LABEL, requesterTodo, staffTodo, statusSentence, type HardwareTicketPhase, type RequestStatus, type TicketHardwareRequest,
} from './hardwareFlow';
import { HandoverChatCard } from './HandoverChatCard';
import { HardwareRequesterActions } from './HardwareRequesterActions';
import { HardwareProgress } from './HardwareProgress';
import { useAnswerProposal } from './useTicketHardware';
import { useIsNarrowInspector } from '../../hooks/useTicketViewport';
import './ticket-hardware.css';

export interface HardwarePhaseEvent {
    id: string;
    number: string;
    phase: HardwareTicketPhase;
    at?: string | null;
    directHandover?: boolean;
    withoutRequester?: boolean;
    notes?: string;
    photoUrl?: string;
    recipientName?: string | null;
    items?: { name: string; quantity: number; codes: string[]; noAssetCode?: boolean }[];
}

interface HardwareRequestCardProps {
    event: HardwarePhaseEvent;
    actorName?: string | null;
    reason?: string | null;
    content?: string | null;
    signatureSource?: TicketSignatureSource;
    savedForNext?: boolean;
    createdAt: string;
    /** Live state; undefined while loading or when the viewer cannot read it. */
    request?: TicketHardwareRequest;
    ticketId: string;
    /** The ticket's requester (answers the proposal); staff only follow it. */
    isRequester: boolean;
    hardwareBasePath: string;
    /** What this step did to the ticket (closed it, handed it back), if anything. */
    ticketMove?: LinkedTicketMove;
}

const WIB = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const PHASE: Record<Exclude<HardwareTicketPhase, 'PROPOSED'>, PhaseLineMeta> = {
    SUBMITTED: { icon: ThumbsUp, text: 'disetujui pemohon dan diajukan', tone: 'ok' },
    DECLINED: { icon: CircleSlash, text: 'ditolak pemohon', tone: 'bad' },
    WITHDRAWN: { icon: CircleSlash, text: 'ditarik tim IT', tone: 'info' },
    APPROVED: { icon: CheckCircle2, text: 'disetujui ICT', tone: 'ok' },
    REJECTED: { icon: XCircle, text: 'ditolak ICT', tone: 'bad' },
    REVIEWED: { icon: ShieldCheck, text: 'ditinjau tim IT', tone: 'info' },
    SIGNED: { icon: PenLine, text: 'ditandatangani penyetuju', tone: 'ok' },
    RETURNED: { icon: RotateCcw, text: 'dikembalikan ke IT untuk diubah', tone: 'warn' },
    REMINDED: { icon: Bell, text: 'pengingat persetujuan dikirim', tone: 'info' },
    PROCUREMENT_DONE: { icon: PackageCheck, text: 'selesai pengadaan', tone: 'ok' },
    SCHEDULE_PROPOSED: { icon: CalendarCheck, text: 'punya usulan jadwal pemasangan, menunggu pemohon', tone: 'warn' },
    RESCHEDULE_REQUESTED: { icon: CalendarClock, text: 'pemohon minta jadwal pemasangan lain', tone: 'warn' },
    SCHEDULED: { icon: CalendarCheck, text: 'dijadwalkan pemasangan', tone: 'info' },
    INSTALLED: { icon: Wrench, text: 'selesai dipasang, menunggu konfirmasi pemohon', tone: 'warn' },
    ISSUE_REPORTED: { icon: MessageSquareWarning, text: 'dilaporkan bermasalah oleh pemohon', tone: 'bad' },
    COMPLETED: { icon: CheckCircle2, text: 'selesai', tone: 'ok' },
    CANCELLED: { icon: XCircle, text: 'dibatalkan', tone: 'bad' },
};

const FALLBACK_PHASE: PhaseLineMeta = { icon: ShieldCheck, text: 'diperbarui', tone: 'info' };

const STATUS_TONE: Partial<Record<RequestStatus, TicketPillTone>> = {
    DRAFT: 'amber', COMPLETED: 'green', CLOSED: 'green', REJECTED: 'red', CANCELLED: 'neutral', AWAITING_USER_CONFIRMATION: 'amber',
};

/** A hardware request message in the ticket chat: the proposal and direct-handover / without-requester summary as cards, later steps as one-line events. */
export const HardwareRequestCard: React.FC<HardwareRequestCardProps> = (props) => {
    if (props.event.phase === 'PROPOSED') return <ProposalCard {...props} />;
    if (props.event.phase === 'INSTALLED' && (props.event.directHandover || props.event.withoutRequester)) {
        return (
            <>
                <PhaseLine {...props} />
                <HandoverChatCard
                    event={props.event}
                    actorName={props.actorName}
                    reason={props.reason}
                    signatureSource={props.signatureSource}
                    createdAt={props.createdAt}
                    request={props.request}
                    hardwareBasePath={props.hardwareBasePath}
                />
            </>
        );
    }
    return <PhaseLine {...props} />;
};

function PhaseLine({ event, actorName, reason, content, signatureSource, savedForNext, createdAt, hardwareBasePath, ticketMove }: HardwareRequestCardProps) {
    const known = PHASE[event.phase as Exclude<HardwareTicketPhase, 'PROPOSED'>];
    const withoutRequesterNote = event.notes ?? reason ?? '';
    const isWithoutRequester = event.phase === 'INSTALLED' && event.withoutRequester;
    const meta = isWithoutRequester
        ? { icon: PackageCheck, text: `Diselesaikan ICT tanpa respons pemohon: ${withoutRequesterNote}`, tone: 'ok' as const }
        : event.phase === 'INSTALLED' && event.directHandover
            ? { icon: PackageCheck, text: 'diserahkan langsung (jadwal dilewati), menunggu konfirmasi pemohon', tone: 'ok' as const }
            : (known ?? FALLBACK_PHASE);
    const text = isWithoutRequester || (event.phase === 'INSTALLED' && event.directHandover)
        ? meta.text
        : phaseLineText(event.phase, known?.text, content);
    const Icon = meta.icon;
    return (
        <div className={cn('thw-line', `is-${meta.tone}`)}>
            <span className="thw-line-ico"><Icon aria-hidden="true" /></span>
            <span className="thw-line-text">
                <Link to={`${hardwareBasePath}/${event.id}`}><b>{event.number}</b></Link> {text}{ticketMove && `. ${TICKET_MOVE_TEXT[ticketMove]}`}
                {(event.phase === 'SCHEDULED' || event.phase === 'SCHEDULE_PROPOSED') && event.at && <> · <b>{WIB.format(new Date(event.at))} WIB</b></>}
                {signatureSource && <> · <b>{SIGNATURE_SOURCE_LABEL[signatureSource]}</b></>}
                {actorName && <span className="thw-line-by"> · {toDisplayName(actorName)}</span>}
                {reason && !isWithoutRequester && <span className="thw-line-reason">“{reason}”</span>}
                {savedForNext && <span className="block text-[11.5px] text-slate-500">TTD disimpan untuk berikutnya (Settings › Tanda tangan saya)</span>}
            </span>
            <time dateTime={createdAt}>{formatMessageTime(createdAt)}</time>
        </div>
    );
}

function ProposalCard({ event, actorName, createdAt, request, ticketId, isRequester, hardwareBasePath }: HardwareRequestCardProps) {
    const { accept, decline, withdraw } = useAnswerProposal(ticketId);
    const [confirmDecline, setConfirmDecline] = useState(false);
    const isNarrow = useIsNarrowInspector();
    const [cardExpanded, setCardExpanded] = useState(false);
    const pending = request?.status === 'DRAFT';
    const busy = accept.isPending || decline.isPending || withdraw.isPending;
    const todo = isRequester && request ? requesterTodo(request) : null;
    // Staff see where ICT stands next; the work itself happens on the Hardware Request page.
    const nextForIct = !isRequester && request ? staffTodo(request) : null;
    const href = `${hardwareBasePath}/${event.id}`;
    const statusText = request ? statusSentence(request) : 'Memuat detail…';
    const itemSummary = request?.items?.length
        ? `${request.items[0].name}${request.items.length > 1 ? ` +${request.items.length - 1}` : ''} · ${event.number}`
        : event.number;

    if (isNarrow && !cardExpanded) {
        return (
            <article className="thw-card cc-mini" aria-label={`Usulan hardware ${event.number}`}>
                <span className="thw-card-ico"><Cpu aria-hidden="true" /></span>
                <div className="cc-mini__t">
                    <b>Hardware · {itemSummary}</b>
                    <small>{statusText}</small>
                </div>
                {request && <TicketPill tone={STATUS_TONE[request.status] ?? 'navy'}>{statusText}</TicketPill>}
                <button type="button" className="req-btn req-btn--sm" onClick={() => setCardExpanded(true)}>
                    Lihat detail
                    <ChevronDown aria-hidden="true" />
                </button>
            </article>
        );
    }

    return (
        <article className="thw-card" aria-label={`Usulan hardware ${event.number}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico"><Cpu aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>Usulan hardware</b>
                    <small>{event.number}{request ? ` · ${FLOW_LABEL[request.requestType]}` : ''}</small>
                </span>
                {isNarrow && (
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost ml-auto" onClick={() => setCardExpanded(false)}>
                        Tutup
                        <ChevronUp aria-hidden="true" />
                    </button>
                )}
            </header>
            {request && <TicketPill tone={STATUS_TONE[request.status] ?? 'navy'} className="thw-card-state">{statusSentence(request)}</TicketPill>}

            {request ? (<>
                <ul className="thw-card-items">
                    {request.items.map((item) => (
                        <li key={item.name}><span>{item.name}</span><b>×{item.quantity}</b></li>
                    ))}
                </ul>
                {request.justification && <p className="thw-card-why">{request.justification}</p>}
                {!pending && <HardwareProgress request={request} />}
                {request.status === 'REJECTED' && request.rejectReason && <p className="thw-card-note">Alasan ICT: {request.rejectReason}</p>}
                {todo && <HardwareRequesterActions request={request} ticketId={ticketId} href={href} />}
            </>) : <p className="thw-card-why">Memuat detail…</p>}

            <footer className="thw-card-foot">
                <span className="thw-card-meta">
                    {actorName ? `Diusulkan ${toDisplayName(actorName)}` : 'Diusulkan tim IT'} · {formatMessageTime(createdAt)}
                </span>
                {pending && isRequester && !confirmDecline && (<>
                    <Button type="button" variant="soft" onClick={() => setConfirmDecline(true)} disabled={busy}>Tolak</Button>
                    <Button type="button" variant="primary" onClick={() => accept.mutate(event.id)} loading={accept.isPending} disabled={busy}>
                        Setujui &amp; ajukan
                    </Button>
                </>)}
                {pending && isRequester && confirmDecline && (<>
                    <span className="thw-card-ask">Tolak usulan ini?</span>
                    <Button type="button" variant="soft" onClick={() => setConfirmDecline(false)} disabled={busy}>Batal</Button>
                    <Button type="button" variant="danger" onClick={() => decline.mutate(event.id)} loading={decline.isPending} disabled={busy}>
                        Ya, tolak
                    </Button>
                </>)}
                {pending && !isRequester && !confirmDecline && (
                    <Button type="button" variant="subtle" onClick={() => setConfirmDecline(true)}>Tarik usulan</Button>
                )}
                {pending && !isRequester && confirmDecline && (<>
                    <span className="thw-card-ask">Tarik usulan ini?</span>
                    <Button type="button" variant="soft" onClick={() => setConfirmDecline(false)} disabled={busy}>Batal</Button>
                    <Button type="button" variant="danger" onClick={() => withdraw.mutate(event.id)} loading={withdraw.isPending} disabled={busy}>
                        Ya, tarik
                    </Button>
                </>)}
                {!pending && request && (
                    <Button asChild variant={nextForIct ? 'primary' : 'soft'}>
                        <Link to={href}>{nextForIct ?? 'Lihat detail'}<ArrowUpRight aria-hidden="true" /></Link>
                    </Button>
                )}
            </footer>
        </article>
    );
}

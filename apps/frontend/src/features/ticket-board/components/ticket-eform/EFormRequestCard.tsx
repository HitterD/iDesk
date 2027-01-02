import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowUpRight, Bell, Check, CheckCircle2, ChevronDown, ChevronUp, CircleSlash, FileCheck, FileSignature, KeyRound, MessageSquareWarning, PenLine, RotateCcw,
    ShieldCheck, ThumbsUp, Undo2, Upload, UserCheck, XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { cn } from '@/lib/utils';
import { getTypeConfig } from '@/features/request-center/components/eform/eform-vocabulary';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import {
    phaseLineText,
    SIGNATURE_SOURCE_LABEL,
    TICKET_MOVE_TEXT,
    type LinkedTicketMove,
    type PhaseLineMeta,
    type TicketSignatureSource,
} from '../ticket-detail/ActivityEvent';
import { currentStep, flowSteps, isStopped, staffTodo, statusSentence, type EFormStatus, type EFormTicketPhase, type TicketEFormRequest } from './eformFlow';
import { SimpleEFormCard } from './SimpleEFormCard';
import { CLOSED_KEEPING_ACCESS_LABEL } from '../request-flow/flowTypes';
import { useCancelEFormProposal } from './useTicketEForm';
import { useIsNarrowInspector } from '../../hooks/useTicketViewport';
import '../ticket-hardware/ticket-hardware.css';
import './ticket-eform.css';

export interface EFormPhaseEvent {
    id: string;
    code: string;
    formType: string;
    phase: EFormTicketPhase;
    withoutRequester?: boolean;
    notes?: string;
}

interface EFormRequestCardProps {
    event: EFormPhaseEvent;
    actorName?: string | null;
    reason?: string | null;
    content?: string | null;
    signatureSource?: TicketSignatureSource;
    savedForNext?: boolean;
    createdAt: string;
    /** Live state; undefined while loading or when the viewer cannot read it. */
    request?: TicketEFormRequest;
    ticketId: string;
    /** The ticket's requester (signs the proposal); staff only follow it. */
    isRequester: boolean;
    /** E-form pages of the viewer's portal, e.g. /client/eform-access. */
    eformBasePath: string;
    /** What this step did to the ticket (closed it, handed it back), if anything. */
    ticketMove?: LinkedTicketMove;
}

const PHASE: Record<Exclude<EFormTicketPhase, 'PROPOSED'>, PhaseLineMeta> = {
    SUBMITTED: { icon: ThumbsUp, text: 'diajukan', tone: 'ok' },
    UPLOADED: { icon: Upload, text: 'mengunggah form ber-TTD', tone: 'info' },
    REVISION_REQUESTED: { icon: Undo2, text: 'meminta revisi form ber-TTD', tone: 'warn' },
    DECLINED: { icon: CircleSlash, text: 'ditolak pemohon', tone: 'bad' },
    WITHDRAWN: { icon: CircleSlash, text: 'ditarik tim IT', tone: 'info' },
    CLOSED_WITHOUT_ACCESS: { icon: CircleSlash, text: 'ditutup tanpa pemberian akses', tone: 'info' },
    // Whether the GM comes next is the request's own setting (and may change); the live card shows the next step.
    MANAGER_APPROVED: { icon: UserCheck, text: 'disetujui atasan', tone: 'ok' },
    GM_APPROVED: { icon: PenLine, text: 'disetujui GM, diteruskan ke ICT', tone: 'ok' },
    GRANTED: { icon: KeyRound, text: 'aktif', tone: 'ok' },
    REJECTED: { icon: XCircle, text: 'ditolak', tone: 'bad' },
    REVIEWED: { icon: ShieldCheck, text: 'ditinjau tim IT', tone: 'info' },
    SIGNED: { icon: PenLine, text: 'ditandatangani penyetuju', tone: 'ok' },
    RETURNED: { icon: RotateCcw, text: 'dikembalikan ke IT untuk diubah', tone: 'warn' },
    REMINDED: { icon: Bell, text: 'pengingat persetujuan dikirim', tone: 'info' },
    FULFILLED: { icon: KeyRound, text: 'akses diberikan', tone: 'ok' },
    CONFIRMED: { icon: CheckCircle2, text: 'dikonfirmasi selesai', tone: 'ok' },
    DOCUMENT_REPAIRED: { icon: FileCheck, text: 'dokumen final diperbaiki', tone: 'info' },
    ISSUE_REPORTED: { icon: MessageSquareWarning, text: 'dilaporkan belum berfungsi', tone: 'bad' },
};

const FALLBACK_PHASE: PhaseLineMeta = { icon: ShieldCheck, text: 'diperbarui', tone: 'info' };

const STATUS_TONE: Partial<Record<EFormStatus, TicketPillTone>> = {
    DRAFT: 'amber', AWAITING_SIGNED_UPLOAD: 'amber', PENDING_REVIEW: 'amber', PENDING_MANAGER: 'amber', PENDING_GM: 'amber', PENDING_ICT: 'amber',
    AWAITING_CONFIRMATION: 'amber', CONFIRMED: 'green', REJECTED: 'red', CANCELLED: 'neutral',
};

/** An e-form access message in the ticket chat: proposal card, simple-flow live card, or phase line. */
export const EFormRequestCard: React.FC<EFormRequestCardProps> = (props) => {
    if (props.event.phase === 'PROPOSED') return <ProposalCard {...props} />;
    if (props.event.phase === 'SUBMITTED' && props.request?.approvalMode === 'PAPER_UPLOAD') {
        return <SimpleEFormCard ticketId={props.ticketId} event={props.event} actorName={props.actorName} createdAt={props.createdAt} request={props.request} isRequester={props.isRequester} />;
    }
    return <PhaseLine {...props} />;
};

function PhaseLine({ event, actorName, reason, content, signatureSource, savedForNext, createdAt, eformBasePath, ticketMove }: EFormRequestCardProps) {
    const known = PHASE[event.phase as Exclude<EFormTicketPhase, 'PROPOSED'>];
    const isWithoutRequester = event.phase === 'FULFILLED' && Boolean(event.withoutRequester);
    const notes = event.notes ?? reason ?? '';
    const meta = isWithoutRequester ? { icon: CheckCircle2, text: `Diselesaikan ICT tanpa respons pemohon: ${notes}`, tone: 'ok' as const } : (known ?? FALLBACK_PHASE);
    // The message itself says which closing it was: an access given earlier is not "not given".
    const keptAccess = event.phase === 'CLOSED_WITHOUT_ACCESS' && Boolean(content?.startsWith(CLOSED_KEEPING_ACCESS_LABEL));
    const delegatedSubmitted = event.phase === 'SUBMITTED' && Boolean(content && /\bmembuat\b.+\buntuk\b/i.test(content));
    const text = isWithoutRequester
        ? meta.text
        : keptAccess
            ? 'ditutup tanpa form ber-TTD baru'
            : delegatedSubmitted
                ? content!.replace(/^System:\s*/i, '').trim()
                : phaseLineText(event.phase, known?.text, content);
    const moveText = ticketMove
        ? (event.phase === 'CLOSED_WITHOUT_ACCESS' && ticketMove === 'closed' ? 'Tiket ditutup' : TICKET_MOVE_TEXT[ticketMove])
        : null;
    const Icon = meta.icon;
    return (
        <div className={cn('thw-line', `is-${meta.tone}`)}>
            <span className="thw-line-ico"><Icon aria-hidden="true" /></span>
            <span className="thw-line-text">
                <Link to={`${eformBasePath}/${event.id}`}><b>{getTypeConfig(event.formType).label} {event.code}</b></Link> {text}{moveText && `. ${moveText}`}
                {signatureSource && <> · <b>{SIGNATURE_SOURCE_LABEL[signatureSource]}</b></>}
                {actorName && !delegatedSubmitted && <span className="thw-line-by"> · {toDisplayName(actorName)}</span>}
                {reason && !isWithoutRequester && <span className="thw-line-reason">“{reason}”</span>}
                {savedForNext && <span className="block text-[11.5px] text-slate-500">TTD disimpan untuk berikutnya (Settings › Tanda tangan saya)</span>}
            </span>
            <time dateTime={createdAt}>{formatMessageTime(createdAt)}</time>
        </div>
    );
}

/** Step bar, same look as the hardware request's; `compact` is the labelless sidebar version. */
export const EFormProgress: React.FC<{ request: Pick<TicketEFormRequest, 'formType' | 'status' | 'requiresGm'>; compact?: boolean }> = ({ request, compact = false }) => {
    const steps = flowSteps(request.formType, request.requiresGm);
    const current = currentStep(request.formType, request.status, request.requiresGm);
    const done = request.status === 'CONFIRMED';
    return (
        <ol className={cn('thw-steps', isStopped(request.status) && 'is-stopped', compact && 'is-compact')} aria-label="Progres akses E-Form">
            {steps.map((step, index) => {
                const state = done || index < current ? 'done' : index === current ? 'current' : 'todo';
                return (
                    <li key={step.label} className={`is-${state}`} title={compact ? step.label : undefined} aria-current={state === 'current' ? 'step' : undefined}>
                        <span className="thw-dot">{state === 'done' && <Check aria-hidden="true" />}</span>
                        <span className="thw-step-label">{step.label}</span>
                    </li>
                );
            })}
        </ol>
    );
};

function ProposalCard({ event, actorName, createdAt, request, ticketId, isRequester, eformBasePath }: EFormRequestCardProps) {
    const cancel = useCancelEFormProposal(ticketId, isRequester);
    const [confirmCancel, setConfirmCancel] = useState(false);
    const isNarrow = useIsNarrowInspector();
    const [cardExpanded, setCardExpanded] = useState(false);
    const type = getTypeConfig(request?.formType ?? event.formType);
    const TypeIcon = type.icon;
    const pending = request?.status === 'DRAFT';
    const nextForIct = !isRequester && request ? staffTodo(request) : null;
    // The requester signs on the e-form page, prefilled from this proposal, and comes back to the ticket.
    const signHref = `${eformBasePath}/new?proposal=${event.id}&ticket=${ticketId}`;
    // The detail page offers ICT the right action per access type (credentials, or fulfil for existing accounts).
    const detailHref = `${eformBasePath}/${event.id}`;
    const statusText = request ? statusSentence(request) : 'Memuat detail…';

    if (isNarrow && !cardExpanded) {
        return (
            <article className="thw-card cc-mini" aria-label={`Usulan ${type.label} ${event.code}`}>
                <span className="thw-card-ico is-eform"><TypeIcon aria-hidden="true" /></span>
                <div className="cc-mini__t">
                    <b>{pending ? `Usulan ${type.label}` : `E-Form ${type.label}`} · {request?.documentNumber ?? event.code}</b>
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
        <article className="thw-card" aria-label={`Usulan ${type.label} ${event.code}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico is-eform"><TypeIcon aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>Usulan {type.label}</b>
                    <small>E-Form {event.code}{request?.documentNumber ? ` · No. ${request.documentNumber}` : ''}</small>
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
                {request.note && <p className="thw-card-why">{request.note}</p>}
                {!pending && <EFormProgress request={request} />}
                {request.status === 'REJECTED' && request.rejectionReason && <p className="thw-card-note">Alasan: {request.rejectionReason}</p>}
                {request.status === 'CANCELLED' && request.administrativeClosureReason?.trim() && (
                    <p className="thw-card-note">Alasan penutupan: {request.administrativeClosureReason.trim()}</p>
                )}
                {pending && isRequester && (
                    <p className="thw-ask-q"><FileSignature aria-hidden="true" />Lengkapi data, pilih atasan penyetuju lalu tanda tangan. Sebagian sudah diisi tim IT.</p>
                )}
            </>) : <p className="thw-card-why">Memuat detail…</p>}

            <footer className="thw-card-foot">
                <span className="thw-card-meta">
                    {actorName ? `Diusulkan ${toDisplayName(actorName)}` : 'Diusulkan tim IT'} · {formatMessageTime(createdAt)}
                </span>
                {pending && !confirmCancel && (isRequester ? (<>
                    <Button type="button" variant="soft" onClick={() => setConfirmCancel(true)}>Tolak</Button>
                    <Button asChild variant="primary">
                        <Link to={signHref}><FileSignature aria-hidden="true" />Lengkapi &amp; tanda tangani</Link>
                    </Button>
                </>) : (
                    <Button type="button" variant="subtle" onClick={() => setConfirmCancel(true)}>Tarik usulan</Button>
                ))}
                {pending && confirmCancel && (<>
                    <span className="thw-card-ask">{isRequester ? 'Tolak usulan ini?' : 'Tarik usulan ini?'}</span>
                    <Button type="button" variant="soft" onClick={() => setConfirmCancel(false)} disabled={cancel.isPending}>Batal</Button>
                    <Button type="button" variant="danger" onClick={() => cancel.mutate(event.id)} loading={cancel.isPending}>
                        {isRequester ? 'Ya, tolak' : 'Ya, tarik'}
                    </Button>
                </>)}
                {!pending && request && request.status !== 'CANCELLED' && (
                    <Button asChild variant={nextForIct ? 'primary' : 'soft'}>
                        <Link to={detailHref}>
                            {request.status === 'CONFIRMED' && isRequester ? <><CheckCircle2 aria-hidden="true" />Lihat akses</> : nextForIct ?? 'Lihat detail'}
                            <ArrowUpRight aria-hidden="true" />
                        </Link>
                    </Button>
                )}
            </footer>
        </article>
    );
}

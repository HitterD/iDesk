import { canEditRequest } from './approvalLabels';
import { useState } from 'react';
import { AlertTriangle, ArrowUp, Check, ChevronDown, ChevronUp, Clock, FileText, NotebookPen } from 'lucide-react';
import { isAdministrativeClosure, type RequestFlowView } from './flowTypes';
import { useAuth } from '@/stores/useAuth';
import { IctNoteLine } from './IctNoteLine';
import { nextStep, type StepAction } from './nextStep';
import { stageInfo } from './progress';
import { stepIcon } from './stepIcons';
import '../ticket-detail/ticket-detail-compact.css';
import './request-flow-handover.css';

interface NextStepBarProps {
    view: RequestFlowView;
    /** Runs the dialog or call behind an action name (`review`, `approve`, `confirm`, ...). */
    onAct: (act: string) => void;
    /** Opens the request's latest document preview/tab from the expanded status detail. */
    onOpenDocument?: () => void;
}

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });

function ActionButton({ action, primary, small, onAct }: { action: StepAction; primary?: boolean; small?: boolean; onAct: (act: string) => void }) {
    const Icon = stepIcon(action.icon);
    return (
        <button
            type="button"
            data-primary={primary ? 'true' : undefined}
            className={`req-btn ${small ? 'req-btn--sm' : ''} ${primary ? 'req-btn--primary' : ''} ${action.cls ? `req-btn--${action.cls}` : ''} ${action.danger ? 'is-danger' : ''}`}
            onClick={() => onAct(action.act)}
        >
            {Icon && <Icon aria-hidden="true" />}
            {action.label}
        </button>
    );
}

/** Concise one-line status sentence for the 44 px collapsed status bar. */
function conciseStatusTitle(view: RequestFlowView, fallbackTitle: string): string {
    if ((view.phase === 'appr_mgr' || view.phase === 'appr_gm') && view.approvals?.length) {
        const currentRole = view.phase === 'appr_mgr' ? 'MANAGER' : 'GM';
        const awaited = view.approvals.find((row) => row.role === currentRole);
        if (awaited?.name) return `Menunggu tanda tangan ${awaited.name} (${awaited.label})`;
    }
    return fallbackTitle;
}

/**
 * Unified slim status & next-step bar (~44 px collapsed, expandable via "Detail").
 * Merges NextStepBar + unsigned-form yellow banner + RequestStatusCard into one compact bar.
 */
export function NextStepBar({ view, onAct, onOpenDocument }: NextStepBarProps) {
    const { user } = useAuth();
    const original = nextStep(view, user?.id);
    const edit: StepAction = { act: 'editDetails', label: 'Ubah permintaan' };
    const step = view.viewerRoleInFlow === 'REQUESTER' && canEditRequest(view)
        ? { ...original, second: original.second ?? edit, more: original.second ? [...original.more, edit] : original.more }
        : original;
    const { stages, curIdx } = stageInfo(view);
    const [expanded, setExpanded] = useState(false);
    const Icon = stepIcon(step.icon);
    const finished = view.phase === 'done' || view.phase === 'rejected';
    const stageShort = finished
        ? (view.phase === 'done' ? (view.resolved ? 'Resolved' : 'Selesai') : isAdministrativeClosure(view) ? 'Ditutup' : view.accessKept ? 'Dibatalkan' : 'Ditolak')
        : `Tahap ${curIdx + 1}/${stages.length}`;
    const stageText = finished ? stageShort : `${stageShort} · ${stages[curIdx].name}`;
    const inlineAction = step.primary ?? step.second;
    const parallelSecond = step.primary && original.second ? original.second : undefined;
    const summaryLine = conciseStatusTitle(view, step.title);
    // A paper form carries its signatures; iDesk never records them one by one, so "belum" would be wrong once it is in.
    const signedOnPaper = view.eform?.approvalMode === 'PAPER_UPLOAD' && view.phase !== 'upload';
    const regionLabel = view.viewerRoleInFlow === 'REQUESTER' ? 'Status permintaan Anda' : 'Langkah berikutnya';

    return (
        <div
            className={`sbar ${step.mine ? 'is-mine' : `sbar--${step.tone}`}`}
            role="region"
            aria-label={regionLabel}
            data-testid="request-status-bar"
        >
            <div className="sbar-row">
                <span className="sbar-ic">{Icon && <Icon aria-hidden="true" />}</span>
                <span className="sbar-turn" title={step.mine ? 'Giliran Anda' : `Bukan giliran Anda · ${stageText}`}>
                    {step.mine ? 'Giliran Anda' : stageShort}
                </span>
                {step.missedSchedule && (
                    <span className="req-turn req-turn--warn"><AlertTriangle aria-hidden="true" />Jadwal terlewat</span>
                )}
                <b className="sbar-t" title={summaryLine}>{summaryLine}</b>
                <span className="td-spacer" />
                {inlineAction && (
                    <ActionButton action={inlineAction} primary={Boolean(step.primary)} small onAct={onAct} />
                )}
                {parallelSecond && (
                    <ActionButton action={parallelSecond} small onAct={onAct} />
                )}
                <button
                    type="button"
                    className="req-btn req-btn--sm req-btn--ghost sbar-toggle"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((prev) => !prev)}
                >
                    {expanded ? <>Tutup<ChevronUp aria-hidden="true" /></> : <>Detail<ChevronDown aria-hidden="true" /></>}
                </button>
            </div>

            {view.eform?.ictNote && <IctNoteLine key={view.eform.ictNote} note={view.eform.ictNote} />}

            {expanded && (
                <div className="sb-detail" data-testid="request-status-detail">
                    <p className="sb-stage">{stageText}{view.phaseLabel && view.phaseLabel !== stageText ? ` · ${view.phaseLabel}` : ''}</p>
                    {step.sub && <p>{step.sub}</p>}
                    {view.returnedReason && (
                        <p className="sb-warn"><b>Dikembalikan ke IT:</b> {view.returnedReason}</p>
                    )}
                    {Boolean(view.approvals?.length) && !signedOnPaper && (
                        <ul className="sb-appr" aria-label="Status persetujuan">
                            {view.approvals?.map((row) => (
                                <li key={row.role} className={row.signed ? 'ok' : undefined}>
                                    {row.signed ? <Check aria-hidden="true" /> : <Clock aria-hidden="true" />}
                                    <b>{row.name || row.label}</b>
                                    <small>
                                        {row.name ? `${row.label} · ` : ''}
                                        {row.signed ? `Sudah TTD${row.signedAt ? ` (${dateLabel.format(new Date(row.signedAt))})` : ''}` : 'belum'}
                                    </small>
                                </li>
                            ))}
                        </ul>
                    )}
                    {(Boolean(step.primary && step.second && !parallelSecond) || Boolean(onOpenDocument) || step.more.length > 0) && (
                        <div className="sb-more">
                            {step.primary && step.second && !parallelSecond && <ActionButton action={step.second} small onAct={onAct} />}
                            {onOpenDocument && (
                                <button type="button" className="req-btn req-btn--sm" onClick={onOpenDocument}>
                                    <FileText aria-hidden="true" />
                                    Lihat dokumen v{view.documentVersion}
                                </button>
                            )}
                            {step.more.map((item) => (
                                <ActionButton key={item.act} action={item} small onAct={onAct} />
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

/** Floating zero-height status/action entry shown when `.sbar` inside `.chat-stream` scrolls out of view. */
export function NextStepFloatBar({ view, onAct, onJumpToBar }: {
    view: RequestFlowView;
    onAct: (act: string) => void;
    onJumpToBar?: () => void;
}) {
    const { user } = useAuth();
    const original = nextStep(view, user?.id);
    const edit: StepAction = { act: 'editDetails', label: 'Ubah permintaan' };
    const step = view.viewerRoleInFlow === 'REQUESTER' && canEditRequest(view)
        ? { ...original, second: original.second ?? edit, more: original.second ? [...original.more, edit] : original.more }
        : original;
    const { stages, curIdx } = stageInfo(view);
    const finished = view.phase === 'done' || view.phase === 'rejected';
    const stageShort = finished
        ? (view.phase === 'done' ? (view.resolved ? 'Resolved' : 'Selesai') : isAdministrativeClosure(view) ? 'Ditutup' : view.accessKept ? 'Dibatalkan' : 'Ditolak')
        : `Tahap ${curIdx + 1}/${stages.length}`;
    const inlineAction = step.primary ?? step.second;
    const parallelSecond = step.primary && original.second ? original.second : undefined;
    const summaryLine = conciseStatusTitle(view, step.title);

    return (
        <div className="sbar-float-wrap">
            <div
                className={`sbar-float ${step.mine ? 'is-mine' : ''}`}
                role="region"
                aria-label="Ringkasan status permintaan mengambang"
                data-testid="request-status-float"
            >
                <span className="sbar-turn">{step.mine ? 'Giliran Anda' : stageShort}</span>
                {step.missedSchedule && (
                    <span className="req-turn req-turn--warn"><AlertTriangle aria-hidden="true" />Jadwal terlewat</span>
                )}
                <b className="sbar-t" title={summaryLine}>{summaryLine}</b>
                {inlineAction && (
                    <ActionButton action={inlineAction} primary={Boolean(step.primary)} small onAct={onAct} />
                )}
                {parallelSecond && (
                    <ActionButton action={parallelSecond} small onAct={onAct} />
                )}
                {onJumpToBar && view.eform?.ictNote && (
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost" onClick={onJumpToBar}>
                        <NotebookPen aria-hidden="true" />Catatan ICT
                    </button>
                )}
                {onJumpToBar && (
                    <button
                        type="button"
                        className="req-btn req-btn--sm req-btn--ghost"
                        onClick={onJumpToBar}
                        title="Lihat status lengkap di atas"
                        aria-label="Lihat status lengkap di atas"
                    >
                        <ArrowUp aria-hidden="true" />
                        Detail
                    </button>
                )}
            </div>
        </div>
    );
}

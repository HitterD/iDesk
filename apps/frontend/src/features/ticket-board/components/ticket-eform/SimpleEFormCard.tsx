import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, KeyRound, Pencil, Undo2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { TicketPill } from '@/components/ui/ticket-pill';
import { useAuth } from '@/stores/useAuth';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { getTypeConfig } from '@/features/request-center/components/eform/eform-vocabulary';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import { needsNoSignedForm, type SignedUploadFileMeta } from '../request-flow/flowTypes';
import { flowCalls, useRequestFlow, useRequestFlowAction } from '../request-flow/useRequestFlow';
import { DocNumberDialog } from '../request-flow/dialogs/DocNumberDialog';
import { FulfillDialog } from '../request-flow/dialogs/FulfillDialog';
import { ReviseSignedFormDialog } from '../request-flow/dialogs/ReviseSignedFormDialog';
import { UploadSignedFormDialog } from '../request-flow/dialogs/UploadSignedFormDialog';
import { signedFormInUse, useSignedFormChat } from '../request-flow/signedForm';
import { useIsNarrowInspector } from '../../hooks/useTicketViewport';
import { isStopped, type TicketEFormRequest } from './eformFlow';
import { EFORM_STAGES, EFORM_STAGES_UNSIGNED, cardBadge, renumberToast, type CardBadge, type RenumberOutcome } from './eformCardState';
import { LatestSignedVersion, NoSignedForm, VersionHistory } from './SignedFormParts';
import { SignedFormViewerDialog } from './SignedFormViewerDialog';
import { downloadSignedFile } from './signedFormFiles';
// The card's layout (.thw-card, .thw-steps, .thw-card-foot) comes from the shared chat-card sheet: import it here too.
import '../ticket-hardware/ticket-hardware.css';
import './ticket-eform.css';

interface SimpleEFormCardProps {
    ticketId: string;
    event: { id: string; code: string; formType: string };
    actorName?: string | null;
    createdAt: string;
    request: TicketEFormRequest;
    isRequester: boolean;
}

type Dialog = 'upload' | 'revise' | 'valid' | 'number' | null;

function Stepper({ badge, status, stages }: { badge: CardBadge; status: TicketEFormRequest['status']; stages: readonly string[] }) {
    return (
        <ol className={cn('thw-steps', isStopped(status) && 'is-stopped')} aria-label="Progres E-Form">
            {stages.map((label, idx) => {
                const state = status === 'CONFIRMED' || idx < badge.step ? 'done' : idx === badge.step ? 'current' : 'todo';
                return (
                    <li key={label} className={`is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                        <span className="thw-dot">{state === 'done' && <Check aria-hidden="true" />}</span>
                        <span className="thw-step-label">{label}</span>
                    </li>
                );
            })}
        </ol>
    );
}

interface FallbackActionsProps { request: TicketEFormRequest; isRequester: boolean; hasUploads: boolean; revision: boolean; open: (d: Dialog) => void }

/** Only when the ticket has no status bar above (older tickets): the bar is where these actions live otherwise. */
function FallbackActions({ request, isRequester, hasUploads, revision, open }: FallbackActionsProps) {
    if (isRequester) {
        if (request.status !== 'AWAITING_SIGNED_UPLOAD' && request.status !== 'PENDING_ICT') return null;
        return (
            <button type="button" className="req-btn req-btn--sm req-btn--primary req-btn--efb" onClick={() => open('upload')}>
                <Upload aria-hidden="true" />{revision ? 'Upload ulang' : hasUploads ? 'Ganti form' : 'Upload form ber-TTD'}
            </button>
        );
    }
    if (request.status !== 'PENDING_ICT') return null;
    return (
        <>
            {hasUploads && (
                <button type="button" className="req-btn req-btn--sm" onClick={() => open('revise')}><Undo2 aria-hidden="true" /> Minta revisi</button>
            )}
            <button type="button" className="req-btn req-btn--sm req-btn--primary req-btn--green" onClick={() => open('valid')}><Check aria-hidden="true" /> Form valid</button>
        </>
    );
}

/** Chat card on simple wet-signature E-Form tickets: compact 1-row below 1440 px, full card on wide screens or when expanded. */
export const SimpleEFormCard: React.FC<SimpleEFormCardProps> = ({ ticketId, event, actorName, createdAt, request, isRequester }) => {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const { data: flowView, isError: noFlow } = useRequestFlow(ticketId, true);
    const page = useSignedFormChat();
    const flowAction = useRequestFlowAction(ticketId);
    const isNarrow = useIsNarrowInspector();
    const [cardExpanded, setCardExpanded] = useState(false);
    const [openForm, setOpenForm] = useState(false);
    const [dlg, setDlg] = useState<Dialog>(null);
    /** The signed-form version (and file) open in the viewer. */
    const [viewing, setViewing] = useState<{ uploadId: string; fileId?: string } | null>(null);

    const uploads = request.signedUploads ?? [];
    const latest = uploads[0] ?? null;
    const revReason = latest?.status === 'REVISION_REQUESTED' ? latest.revisionReason : null;
    const staleReason = latest?.status === 'STALE' ? latest.revisionReason : null;
    const type = getTypeConfig(request.formType ?? event.formType);
    const unsigned = needsNoSignedForm(flowView);
    const stages: readonly string[] = unsigned ? EFORM_STAGES_UNSIGNED : EFORM_STAGES;
    const badge = cardBadge(request, uploads, isRequester, Boolean(flowView?.accessIssue), unsigned);
    const number = request.documentNumber ?? event.code;
    const canEditNumber = !isRequester && !isStopped(request.status) && request.status !== 'CONFIRMED' && Boolean(request.documentNumber);

    const invalidateAll = () => {
        for (const queryKey of [['request-flow', ticketId], ['ticket', ticketId], ['ticket', ticketId, 'eform-requests'], ['tickets'], ['my-tickets']]) {
            void queryClient.invalidateQueries({ queryKey });
        }
    };
    const editNumber = async (value: string) => {
        const result = (await flowAction.mutateAsync(flowCalls.documentNumber(ticketId, value))) as RenumberOutcome | undefined;
        const note = renumberToast(result);
        toast[note.kind](note.text);
        invalidateAll();
    };
    const download = async (uploadId: string, file: SignedUploadFileMeta) => {
        try {
            await downloadSignedFile(ticketId, uploadId, file);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengunduh form ber-TTD'));
        }
    };
    const viewingUpload = viewing ? uploads.find((u) => u.id === viewing.uploadId) ?? null : null;

    // On the ticket page the signed form has its own card and tab: the chat only says where the request stands.
    if (page && !noFlow) {
        const form = request.status === 'CONFIRMED' ? null : signedFormInUse(flowView);
        return (
            <article className="thw-card cc-mini" aria-label={`E-Form ${number}`}>
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <div className="cc-mini__t">
                    <b>E-Form {type.label} · {number}</b>
                    <small>{badge.step >= 0 && request.status !== 'CONFIRMED' ? `Tahap ${badge.step + 1}/${stages.length}, ` : ''}{badge.text}</small>
                </div>
                <button type="button" className="req-btn req-btn--sm" onClick={() => (form ? setOpenForm(true) : page.openDocument())}>
                    {request.status === 'CONFIRMED' ? 'Dokumen final' : 'Lihat form'}
                </button>
                {form && openForm && <SignedFormViewerDialog ticketId={ticketId} uploadId={form.id} files={form.files} title="Form ber-TTD" onClose={() => setOpenForm(false)} />}
            </article>
        );
    }

    if (isNarrow && !cardExpanded) {
        const stageNum = badge.step >= 0 ? Math.min(badge.step + 1, stages.length) : stages.length;
        return (
            <article className="thw-card cc-mini" aria-label={`E-Form ${number}`}>
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <div className="cc-mini__t">
                    <b>E-Form {type.label} · {number}</b>
                    <small>{badge.step >= 0 ? `Tahap ${stageNum}/${stages.length} · ` : ''}{badge.text}</small>
                </div>
                <button type="button" className="req-btn req-btn--sm" onClick={() => setCardExpanded(true)}>
                    Lihat detail<ChevronDown aria-hidden="true" />
                </button>
            </article>
        );
    }

    return (
        <article className="thw-card" aria-label={`E-Form ${number}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>E-Form {type.label}</b>
                    <small className="tef-sub">
                        <span title="Nomor dokumen">{number}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatMessageTime(createdAt)}</span>
                        {canEditNumber && (
                            <button type="button" className="tef-docno__edit" aria-label="Ubah nomor dokumen" title="Ubah nomor dokumen" onClick={() => setDlg('number')}>
                                <Pencil aria-hidden="true" /> Ubah
                            </button>
                        )}
                    </small>
                </span>
                {isNarrow && (
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost ml-auto" onClick={() => setCardExpanded(false)}>
                        Tutup<ChevronUp aria-hidden="true" />
                    </button>
                )}
            </header>

            <TicketPill tone={badge.tone} className="thw-card-state">{badge.text}</TicketPill>

            <Stepper badge={badge} status={request.status} stages={stages} />

            {request.status === 'CANCELLED' && request.administrativeClosureReason?.trim() && (
                <p className="thw-card-note" role="note">Alasan penutupan: {request.administrativeClosureReason.trim()}</p>
            )}
            {revReason && (
                <p className="thw-card-note" role="note">
                    <b>Alasan revisi{latest?.reviewedByName ? ` (${latest.reviewedByName})` : ''}:</b> {revReason}
                </p>
            )}

            {staleReason && <p className="thw-card-note" role="note">{staleReason}. Unduh/cetak dan upload form yang baru.</p>}

            {latest
                ? <LatestSignedVersion ticketId={ticketId} upload={latest} onView={(uploadId, fileId) => setViewing({ uploadId, fileId })} onDownload={(id, f) => void download(id, f)} />
                : !unsigned && !isStopped(request.status) && <NoSignedForm isRequester={isRequester} actionsAbove={Boolean(flowView)} />}
            <VersionHistory versions={uploads.slice(1)} onView={(uploadId) => setViewing({ uploadId })} onDownload={(id, f) => void download(id, f)} />

            <footer className="thw-card-foot">
                <span className="thw-card-meta">
                    {actorName ? `Diajukan ${toDisplayName(actorName)}` : 'Diajukan pemohon'} · {formatMessageTime(createdAt)}
                </span>
                {!flowView && (
                    <FallbackActions request={request} isRequester={isRequester} hasUploads={uploads.length > 0} revision={Boolean(revReason || staleReason)} open={setDlg} />
                )}
            </footer>

            {viewingUpload && (
                <SignedFormViewerDialog
                    ticketId={ticketId}
                    uploadId={viewingUpload.id}
                    files={viewingUpload.files}
                    initialFileId={viewing?.fileId}
                    title={`Form ber-TTD v${viewingUpload.version}`}
                    onClose={() => setViewing(null)}
                />
            )}
            {dlg === 'upload' && (
                <UploadSignedFormDialog
                    open
                    formType={flowView?.eform?.formType ?? event.formType}
                    signerRuleVersion={flowView?.signerRuleVersion ?? null}
                    signerPolicy={flowView?.signerPolicy ?? null}
                    onClose={() => setDlg(null)}
                    isReupload={uploads.length > 0}
                    onSubmit={async (files) => {
                        const fd = new FormData();
                        files.forEach((f) => fd.append('files', f));
                        await api.post(`/request-flow/${ticketId}/signed-form`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                        toast.success('Form ber-TTD berhasil diunggah');
                        invalidateAll();
                    }}
                />
            )}
            {dlg === 'revise' && (
                <ReviseSignedFormDialog
                    open
                    onClose={() => setDlg(null)}
                    onSubmit={async (reason) => {
                        await api.post(`/request-flow/${ticketId}/signed-form/revise`, { reason });
                        toast.success('Permintaan revisi dikirim');
                        invalidateAll();
                    }}
                />
            )}
            {dlg === 'number' && (
                <DocNumberDialog open onClose={() => setDlg(null)} current={request.documentNumber ?? ''} signedUploaded={uploads.length > 0} onSubmit={editNumber} />
            )}
            {dlg === 'valid' && (
                <FulfillDialog
                    open
                    onClose={() => setDlg(null)}
                    signerName={user?.fullName ?? ''}
                    formType={request.formType}
                    startDate={flowView?.eform?.startDate}
                    endDate={flowView?.eform?.endDate}
                    approvalMode="PAPER_UPLOAD"
                    onSubmit={async (payload) => {
                        await flowAction.mutateAsync(flowCalls.fulfill(ticketId, payload));
                        invalidateAll();
                    }}
                />
            )}
        </article>
    );
};

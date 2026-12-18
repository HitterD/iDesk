import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, Download, Eye, KeyRound, Pencil, Undo2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { useAuth } from '@/stores/useAuth';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { getTypeConfig } from '@/features/request-center/components/eform/eform-vocabulary';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import type { SignedUploadVersion } from '../request-flow/flowTypes';
import { flowCalls, useRequestFlow, useRequestFlowAction } from '../request-flow/useRequestFlow';
import { DocNumberDialog } from '../request-flow/dialogs/DocNumberDialog';
import { FulfillDialog } from '../request-flow/dialogs/FulfillDialog';
import { ReviseSignedFormDialog } from '../request-flow/dialogs/ReviseSignedFormDialog';
import { UploadSignedFormDialog } from '../request-flow/dialogs/UploadSignedFormDialog';
import { useIsNarrowInspector } from '../../hooks/useTicketViewport';
import { isStopped, type TicketEFormRequest } from './eformFlow';
import { UploadedFilePreview } from './UploadedFilePreview';
import { SignedFormViewerDialog } from './SignedFormViewerDialog';
import { downloadSignedFile } from './signedFormFiles';
import './ticket-eform.css';

interface SimpleEFormCardProps {
    ticketId: string;
    event: { id: string; code: string; formType: string };
    actorName?: string | null;
    createdAt: string;
    request: TicketEFormRequest;
    isRequester: boolean;
}

const STAGES = ['Pengajuan', 'Form ber-TTD', 'Konfirmasi ICT', 'Selesai'];

const fmtShort = (iso: string) =>
    new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

function statusBadge(req: TicketEFormRequest, uploads: SignedUploadVersion[], isRequester: boolean): { text: string; tone: TicketPillTone; step: number } {
    if (req.status === 'CONFIRMED') return { text: 'Akses aktif', tone: 'green', step: 3 };
    if (req.status === 'AWAITING_CONFIRMATION') return { text: 'Menunggu konfirmasi pemohon', tone: 'amber', step: 3 };
    if (req.status === 'CANCELLED') return { text: req.administrativeClosureReason?.trim() ? 'Ditutup tanpa pemberian akses' : 'Dibatalkan', tone: 'neutral', step: -1 };
    if (req.status === 'REJECTED') return { text: 'Ditolak', tone: 'red', step: -1 };
    if (uploads[0]?.status === 'REVISION_REQUESTED') return { text: 'Revisi diminta', tone: 'red', step: 1 };
    if (req.status === 'PENDING_ICT') {
        return { text: isRequester ? 'Form diterima, menunggu ICT' : 'Menunggu konfirmasi ICT', tone: 'amber', step: 2 };
    }
    return { text: 'Menunggu form ber-TTD', tone: 'amber', step: 1 };
}

/** Chat card rendered on simple wet-signature E-Form tickets: compact 1-row below 1440 px, full card on wide screens or when expanded. */
export const SimpleEFormCard: React.FC<SimpleEFormCardProps> = ({ ticketId, event, actorName, createdAt, request, isRequester }) => {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const { data: flowView } = useRequestFlow(ticketId, true);
    const fulfillAction = useRequestFlowAction(ticketId);
    const isNarrow = useIsNarrowInspector();
    const [cardExpanded, setCardExpanded] = useState(false);
    const [dlg, setDlg] = useState<'upload' | 'revise' | 'valid' | 'number' | null>(null);
    /** The signed-form version (and file) open in the viewer. */
    const [viewing, setViewing] = useState<{ uploadId: string; fileId?: string } | null>(null);

    const uploads = request.signedUploads ?? [];
    const latest = uploads[0] ?? null;
    const revReason = latest?.status === 'REVISION_REQUESTED' ? latest.revisionReason : null;
    const type = getTypeConfig(request.formType ?? event.formType);
    const badge = statusBadge(request, uploads, isRequester);
    const canUpload = isRequester && (request.status === 'AWAITING_SIGNED_UPLOAD' || request.status === 'PENDING_ICT');
    const canIctAct = !isRequester && request.status === 'PENDING_ICT';
    const canEditNumber = !isRequester && !isStopped(request.status) && request.status !== 'CONFIRMED' && Boolean(request.documentNumber);
    const editNumber = async (value: string) => {
        const result = (await fulfillAction.mutateAsync(flowCalls.documentNumber(ticketId, value))) as { signedFormStale?: boolean };
        if (result?.signedFormStale) toast.warning('Nomor diubah. Form ber-TTD yang sudah diunggah masih memakai nomor lama, minta pemohon menandatangani ulang.');
        invalidateAll();
    };

    const invalidateAll = () => {
        void queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId, 'eform-requests'] });
        void queryClient.invalidateQueries({ queryKey: ['tickets'] });
        void queryClient.invalidateQueries({ queryKey: ['my-tickets'] });
    };

    const downloadVersion = async (up: SignedUploadVersion) => {
        const first = up.files[0];
        if (!first) return;
        try {
            await downloadSignedFile(ticketId, up.id, first);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengunduh versi form'));
        }
    };
    const viewingUpload = viewing ? uploads.find((u) => u.id === viewing.uploadId) ?? null : null;

    if (isNarrow && !cardExpanded) {
        const stageNum = badge.step >= 0 ? Math.min(badge.step + 1, STAGES.length) : STAGES.length;
        return (
            <article className="thw-card cc-mini" aria-label={`E-Form ${request.documentNumber ?? event.code}`}>
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <div className="cc-mini__t">
                    <b>E-Form {type.label} · {request.documentNumber ?? event.code}</b>
                    <small>{badge.step >= 0 ? `Tahap ${stageNum}/${STAGES.length} · ` : ''}{badge.text}</small>
                </div>
                <TicketPill tone={badge.tone}>{badge.text}</TicketPill>
                <button type="button" className="req-btn req-btn--sm" onClick={() => setCardExpanded(true)}>
                    Lihat detail
                    <ChevronDown aria-hidden="true" />
                </button>
            </article>
        );
    }

    return (
        <article className="thw-card" aria-label={`E-Form ${request.documentNumber ?? event.code}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>E-Form {type.label}</b>
                    <small>{request.documentNumber ?? event.code} · {formatMessageTime(createdAt)}</small>
                </span>
                {canEditNumber && (
                    <button type="button" className="req-link" aria-label="Ubah nomor dokumen" onClick={() => setDlg('number')}>
                        <Pencil size={12} aria-hidden="true" /> Ubah nomor
                    </button>
                )}
                {isNarrow && (
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost ml-auto" onClick={() => setCardExpanded(false)}>
                        Tutup
                        <ChevronUp aria-hidden="true" />
                    </button>
                )}
            </header>

            <TicketPill tone={badge.tone} className="thw-card-state">{badge.text}</TicketPill>

            <ol className={cn('thw-steps', isStopped(request.status) && 'is-stopped')} aria-label="Progres E-Form">
                {STAGES.map((label, idx) => {
                    const state = request.status === 'CONFIRMED' || idx < badge.step ? 'done' : idx === badge.step ? 'current' : 'todo';
                    return (
                        <li key={label} className={`is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                            <span className="thw-dot">{state === 'done' && <Check aria-hidden="true" />}</span>
                            <span className="thw-step-label">{label}</span>
                        </li>
                    );
                })}
            </ol>

            {request.status === 'CANCELLED' && request.administrativeClosureReason?.trim() && (
                <p role="note">Alasan penutupan: {request.administrativeClosureReason.trim()}</p>
            )}
            {revReason && (
                <div className="req-statuscard__ret" role="note">
                    <Undo2 aria-hidden="true" />
                    <span><b>Alasan revisi{latest?.reviewedByName ? ` (${latest.reviewedByName})` : ''}:</b> {revReason}</span>
                </div>
            )}

            {latest?.files?.map((f) => (
                <UploadedFilePreview key={f.id} ticketId={ticketId} uploadId={latest.id} file={f} onView={() => setViewing({ uploadId: latest.id, fileId: f.id })} />
            ))}

            {uploads.length > 0 && (
                <ul className="ver-list" aria-label="Riwayat versi form ber-TTD">
                    {uploads.map((up, idx) => {
                        const rowCls = up.status === 'REVISION_REQUESTED' ? 'is-rej' : up.status === 'SUPERSEDED' ? '' : idx === 0 ? 'is-cur' : '';
                        const stateLabel = up.status === 'VALIDATED'
                            ? 'Tervalidasi'
                            : up.status === 'REVISION_REQUESTED'
                            ? 'Diminta revisi'
                            : up.status === 'SUPERSEDED'
                            ? 'Digantikan'
                            : idx === 0
                            ? 'Terbaru'
                            : 'Tersimpan';
                        return (
                            <li key={up.id} className={cn('ver-row', rowCls)}>
                                <span className="ver-v">v{up.version}</span>
                                <div className="ver-t">
                                    <b>{up.files.map((f) => f.fileName).join(', ')}</b>
                                    <small>Diunggah {fmtShort(up.createdAt)}</small>
                                </div>
                                <span className="ver-s">{stateLabel}</span>
                                <span className="ver-acts">
                                    <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-label={`Lihat v${up.version}`} title="Lihat" disabled={up.files.length === 0} onClick={() => setViewing({ uploadId: up.id })}>
                                        <Eye aria-hidden="true" /> Lihat
                                    </button>
                                    <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-label={`Unduh v${up.version}`} title="Unduh" disabled={up.files.length === 0} onClick={() => void downloadVersion(up)}>
                                        <Download aria-hidden="true" />
                                    </button>
                                </span>
                            </li>
                        );
                    })}
                </ul>
            )}

            <footer className="thw-card-foot">
                <span className="thw-card-meta">
                    {actorName ? `Diajukan ${toDisplayName(actorName)}` : 'Diajukan pemohon'} · {formatMessageTime(createdAt)}
                </span>
                {!isRequester && (
                    canIctAct ? (
                        <>
                            {uploads.length > 0 && (
                                <button type="button" className="req-btn" onClick={() => setDlg('revise')}>
                                    <Undo2 size={14} aria-hidden="true" /> Minta revisi
                                </button>
                            )}
                            <button type="button" className="req-btn req-btn--primary req-btn--green" onClick={() => setDlg('valid')}>
                                <Check size={14} aria-hidden="true" /> Form valid
                            </button>
                        </>
                    ) : request.status !== 'CONFIRMED' && request.status !== 'AWAITING_CONFIRMATION' && !isStopped(request.status) ? (
                        <button type="button" className="req-btn" disabled>
                            {revReason ? 'Menunggu unggah ulang' : 'Menunggu form ber-TTD'}
                        </button>
                    ) : null
                )}
                {canUpload && (
                    <button type="button" className="req-btn req-btn--primary req-btn--efb" onClick={() => setDlg('upload')}>
                        <Upload size={14} aria-hidden="true" />
                        {revReason ? 'Upload ulang' : uploads.length > 0 ? 'Ganti form' : 'Upload form ber-TTD'}
                    </button>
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
                    onClose={() => setDlg(null)}
                    formType={request.formType}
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
                    endDate={flowView?.eform?.endDate}
                    approvalMode="PAPER_UPLOAD"
                    onSubmit={async (payload) => {
                        await fulfillAction.mutateAsync(flowCalls.fulfill(ticketId, payload));
                        invalidateAll();
                    }}
                />
            )}
        </article>
    );
};

import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Download, Eye, FileCheck, KeyRound, Undo2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { TicketPill, type TicketPillTone } from '@/components/ui/ticket-pill';
import { useAuth } from '@/stores/useAuth';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { getTypeConfig } from '@/features/request-center/components/eform/eform-vocabulary';
import { formatMessageTime, toDisplayName } from '../ticket-detail/messageThread';
import type { SignedUploadFileMeta, SignedUploadVersion } from '../request-flow/flowTypes';
import { flowCalls, useRequestFlow, useRequestFlowAction } from '../request-flow/useRequestFlow';
import { FulfillDialog } from '../request-flow/dialogs/FulfillDialog';
import { ReviseSignedFormDialog } from '../request-flow/dialogs/ReviseSignedFormDialog';
import { UploadSignedFormDialog } from '../request-flow/dialogs/UploadSignedFormDialog';
import { isStopped, type TicketEFormRequest } from './eformFlow';

interface SimpleEFormCardProps {
    ticketId: string;
    event: { id: string; code: string; formType: string };
    actorName?: string | null;
    createdAt: string;
    request: TicketEFormRequest;
    isRequester: boolean;
}

const STAGES = ['Pengajuan', 'Form ber-TTD', 'Konfirmasi ICT', 'Selesai'];

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtShort = (iso: string) =>
    new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

function statusBadge(req: TicketEFormRequest, uploads: SignedUploadVersion[], isRequester: boolean): { text: string; tone: TicketPillTone; step: number } {
    if (req.status === 'CONFIRMED') return { text: 'Akses aktif', tone: 'green', step: 3 };
    if (req.status === 'CANCELLED') return { text: 'Dibatalkan', tone: 'neutral', step: -1 };
    if (req.status === 'REJECTED') return { text: 'Ditolak', tone: 'red', step: -1 };
    if (uploads[0]?.status === 'REVISION_REQUESTED') return { text: 'Revisi diminta', tone: 'red', step: 1 };
    if (req.status === 'PENDING_ICT') {
        return { text: isRequester ? 'Form diterima, menunggu ICT' : 'Menunggu konfirmasi ICT', tone: 'amber', step: 2 };
    }
    return { text: 'Menunggu form ber-TTD', tone: 'amber', step: 1 };
}

function UploadedFilePreview({ ticketId, uploadId, file }: { ticketId: string; uploadId: string; file: SignedUploadFileMeta }) {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    const isImage = file.mimeType.startsWith('image/');

    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;
        if (!isImage) return;
        api.get(`/request-flow/${ticketId}/signed-form/${uploadId}/files/${file.id}`, { responseType: 'blob' })
            .then((res) => {
                if (!active) return;
                objectUrl = URL.createObjectURL(res.data as Blob);
                setBlobUrl(objectUrl);
            })
            .catch(() => undefined);
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [ticketId, uploadId, file.id, isImage]);

    const openOrDownload = async (download: boolean) => {
        try {
            const res = await api.get(`/request-flow/${ticketId}/signed-form/${uploadId}/files/${file.id}`, { responseType: 'blob' });
            const url = URL.createObjectURL(res.data as Blob);
            if (download) {
                const a = document.createElement('a');
                a.href = url;
                a.download = file.fileName;
                document.body.appendChild(a);
                a.click();
                a.remove();
            } else {
                window.open(url, '_blank', 'noopener');
            }
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal membuka file form ber-TTD'));
        }
    };

    return (
        <div className="up-preview">
            <div className="up-preview__bar">
                <span>
                    <FileCheck size={14} aria-hidden="true" />
                    <b>{file.fileName}</b> · {fmtSize(file.sizeBytes)}
                </span>
                <div>
                    <button type="button" className="req-btn req-btn--ghost" aria-label={`Unduh ${file.fileName}`} onClick={() => void openOrDownload(true)}>
                        <Download size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="req-btn req-btn--ghost" aria-label={`Lihat ${file.fileName}`} onClick={() => void openOrDownload(false)}>
                        <Eye size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>
            {isImage && blobUrl && (
                <div className="up-preview__body">
                    <img src={blobUrl} alt={file.fileName} className="up-preview__img" />
                </div>
            )}
        </div>
    );
}

/** Chat card rendered on simple wet-signature E-Form tickets: 4 stages, file preview, version history, and ICT/user actions. */
export const SimpleEFormCard: React.FC<SimpleEFormCardProps> = ({ ticketId, event, actorName, createdAt, request, isRequester }) => {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const { data: flowView } = useRequestFlow(ticketId, true);
    const fulfillAction = useRequestFlowAction(ticketId);
    const [dlg, setDlg] = useState<'upload' | 'revise' | 'valid' | null>(null);

    const uploads = request.signedUploads ?? [];
    const latest = uploads[0] ?? null;
    const revReason = latest?.status === 'REVISION_REQUESTED' ? latest.revisionReason : null;
    const type = getTypeConfig(request.formType ?? event.formType);
    const badge = statusBadge(request, uploads, isRequester);
    const canUpload = isRequester && (request.status === 'AWAITING_SIGNED_UPLOAD' || request.status === 'PENDING_ICT');
    const canIctAct = !isRequester && request.status === 'PENDING_ICT';

    const invalidateAll = () => {
        void queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId, 'eform-requests'] });
        void queryClient.invalidateQueries({ queryKey: ['tickets'] });
        void queryClient.invalidateQueries({ queryKey: ['my-tickets'] });
    };

    const viewVersion = async (up: SignedUploadVersion) => {
        const first = up.files[0];
        if (!first) return;
        try {
            const res = await api.get(`/request-flow/${ticketId}/signed-form/${up.id}/files/${first.id}`, { responseType: 'blob' });
            const url = URL.createObjectURL(res.data as Blob);
            window.open(url, '_blank', 'noopener');
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal membuka versi form'));
        }
    };

    return (
        <article className="thw-card" aria-label={`E-Form ${request.documentNumber ?? event.code}`}>
            <header className="thw-card-head">
                <span className="thw-card-ico is-eform"><KeyRound aria-hidden="true" /></span>
                <span className="thw-card-title">
                    <b>E-Form {type.label}</b>
                    <small>{request.documentNumber ?? event.code} · {formatMessageTime(createdAt)}</small>
                </span>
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

            {revReason && (
                <div className="req-statuscard__ret" role="note">
                    <Undo2 aria-hidden="true" />
                    <span><b>Alasan revisi{latest?.reviewedByName ? ` (${latest.reviewedByName})` : ''}:</b> {revReason}</span>
                </div>
            )}

            {latest?.files?.map((f) => (
                <UploadedFilePreview key={f.id} ticketId={ticketId} uploadId={latest.id} file={f} />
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
                                <button type="button" className="req-btn req-btn--ghost" aria-label={`Lihat v${up.version}`} onClick={() => void viewVersion(up)}>
                                    <Eye size={14} aria-hidden="true" />
                                </button>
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
                            <button type="button" className="req-btn" onClick={() => setDlg('revise')}>
                                <Undo2 size={14} aria-hidden="true" /> Minta revisi
                            </button>
                            <button type="button" className="req-btn req-btn--primary req-btn--green" onClick={() => setDlg('valid')}>
                                <Check size={14} aria-hidden="true" /> Form valid
                            </button>
                        </>
                    ) : request.status !== 'CONFIRMED' && !isStopped(request.status) ? (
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

import { useState, type RefObject } from 'react';
import { AlertTriangle, ChevronRight, Download, FileCheck, FileText, Image as ImageIcon, Loader2, Printer, RefreshCw, Trash2, Upload, Wrench } from 'lucide-react';
import { SignedFormViewerDialog } from '../ticket-eform/SignedFormViewerDialog';
import { versionState } from '../ticket-eform/eformCardState';
import { UploadSignedFormDialog } from './dialogs/UploadSignedFormDialog';
import { needsNoSignedForm, type FlowRevision, type RequestFlowView, type SignedUploadVersion } from './flowTypes';
import { formOrigin, signedFormName, storedSources, whenText } from './formSources';
import { SIGNED_FORM_ACCEPT, signedFormInUse, useSignedFormUpload } from './signedForm';
import './signed-form-resolve.css';
import './signed-form-card.css';

const NEEDS_NEW: readonly SignedUploadVersion['status'][] = ['STALE', 'REVISION_REQUESTED'];
/** The versions that say something about the request; a file ICT took back does not. */
const counted = (view: RequestFlowView): SignedUploadVersion[] => (view.eform?.signedUploads ?? []).filter((u) => u.status !== 'DISCARDED');
export const latestFinal = (revisions: FlowRevision[]): FlowRevision | undefined =>
    [...revisions].sort((a, b) => b.version - a.version).find((r) => r.kind === 'FIN');

function FormRow({ upload, requesterId, off, label, onOpen }: { upload: SignedUploadVersion; requesterId?: string; off?: boolean; label?: string; onOpen: () => void }) {
    const Icon = upload.files[0]?.mimeType.startsWith('image/') ? ImageIcon : FileText;
    const name = signedFormName(upload);
    return (
        <button type="button" className={`sf-file ${off ? 'is-off' : ''}`} onClick={onOpen} aria-label={`Lihat ${name}`}>
            <span className="sf-ic"><Icon aria-hidden="true" /></span>
            <span className="sf-t"><b title={name}>{name}</b><small>{formOrigin(upload, requesterId)}, {whenText(upload.createdAt)}{label ? ` · ${label}` : ''}</small></span>
            <ChevronRight aria-hidden="true" />
        </button>
    );
}

const Viewer = ({ ticketId, upload, onClose }: { ticketId: string; upload: SignedUploadVersion; onClose: () => void }) => (
    <SignedFormViewerDialog ticketId={ticketId} uploadId={upload.id} files={upload.files} title="Form ber-TTD" onClose={onClose} />
);

interface CardProps { view: RequestFlowView; ticketId: string; requesterId?: string; onDownload?: () => void; onPrint: () => void }

/** The one place of the signed form: empty, being sent, in use, or to be sent again. Files from the chat land here too. */
export function SignedFormCard({ view, ticketId, requesterId, onDownload, onPrint }: CardProps) {
    const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
    const [viewing, setViewing] = useState(false);
    const { sending, error, uploadFiles, discard } = useSignedFormUpload(ticketId);
    const latest = counted(view)[0] ?? null;
    const redo = Boolean(latest && NEEDS_NEW.includes(latest.status));
    const shown = redo ? latest : signedFormInUse(view);
    const inUse = Boolean(shown) && !redo;
    const optional = needsNoSignedForm(view);
    const why = latest?.status === 'STALE' ? `${latest.revisionReason ?? 'Isian diubah'}. ${optional ? 'Form ini tidak dipakai lagi, form baru tidak wajib.' : 'Unduh/cetak dan upload form yang baru.'}` : `ICT minta revisi: ${latest?.revisionReason ?? ''}`;
    return (
        <section className="req-card sf" aria-label="Form ber-TTD" data-inspector-section="doc">
            <h3>
                <FileCheck aria-hidden="true" />Form ber-TTD
                {!sending && inUse && <span className="sf-pill">Dipakai</span>}
                {!sending && redo && <span className="sf-pill is-warn">{optional ? 'Tidak berlaku' : 'Upload ulang'}</span>}
            </h3>
            {redo && !sending && <p className="sf-note" role="status"><AlertTriangle aria-hidden="true" /><span>{why}</span></p>}
            {sending ? (
                <div className="sf-file" role="status">
                    <span className="sf-ic"><Loader2 className="sfr-spin" aria-hidden="true" /></span>
                    <span className="sf-t"><b title={sending.name}>{sending.name}</b>{sending.percent === null ? <small>Mengambil dari chat</small> : <progress className="sf-bar" max={100} value={sending.percent} aria-label="Upload" />}</span>
                </div>
            ) : shown ? <FormRow upload={shown} requesterId={requesterId} off={redo} onOpen={() => setViewing(true)} />
                : <div className="sf-empty"><span className="sf-ic"><Upload aria-hidden="true" /></span><b>{optional ? 'Tidak wajib untuk permintaan ini' : 'Belum ada form'}</b></div>}
            {error && !sending && !uploadDialogOpen && <p className="req-dialog__error" role="alert">{error}</p>}
            {view.eform?.canChangeSignedForm && !sending && (
                <div className="sf-acts">
                    {!inUse && onDownload && <button type="button" className="req-btn req-btn--sm" onClick={onDownload}><Download aria-hidden="true" />Unduh PDF</button>}
                    {!inUse && <button type="button" className="req-btn req-btn--sm" onClick={onPrint}><Printer aria-hidden="true" />Cetak form</button>}
                    <button type="button" className={`req-btn req-btn--sm ${inUse || optional ? '' : 'req-btn--primary req-btn--efb'}`} onClick={() => setUploadDialogOpen(true)}>
                        {inUse && !error ? <RefreshCw aria-hidden="true" /> : <Upload aria-hidden="true" />}{error ? 'Coba lagi' : inUse ? 'Ganti' : 'Upload'}
                    </button>
                    {inUse && view.eform.approvalMode === 'IN_APP' && (
                        <button type="button" className="req-btn req-btn--sm" title="Buang file yang salah" onClick={() => void discard(shown!.id)}><Trash2 aria-hidden="true" />Buang</button>
                    )}
                </div>
            )}
            {uploadDialogOpen && (
                <UploadSignedFormDialog
                    open
                    isReupload={inUse || redo}
                    formType={view.eform?.formType}
                    signerRuleVersion={view.signerRuleVersion ?? null}
                    signerPolicy={view.signerPolicy ?? null}
                    onClose={() => setUploadDialogOpen(false)}
                    onSubmit={uploadFiles}
                />
            )}
            {viewing && shown && <Viewer ticketId={ticketId} upload={shown} onClose={() => setViewing(false)} />}
        </section>
    );
}

/** The hidden file field behind an upload button. */
export function SignedFormInput({ inputRef, label, onFiles }: { inputRef: RefObject<HTMLInputElement | null>; label: string; onFiles: (files: File[]) => void }) {
    return (
        <input ref={inputRef} type="file" multiple hidden accept={SIGNED_FORM_ACCEPT} aria-label={label}
            onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; onFiles(files); }} />
    );
}

interface FinalCardProps {
    view: RequestFlowView; ticketId: string; requesterId?: string; canPrint: boolean;
    onDownload: (version: number) => void; onPrint: () => void; onViewScan: (version: number) => void;
    /** ICT, while the access has not ended. */
    onRepair?: () => void;
}

/** The locked document and the signed form it was made from. */
export function FinalDocumentCard({ view, ticketId, requesterId, canPrint, onDownload, onPrint, onViewScan, onRepair }: FinalCardProps) {
    const [viewing, setViewing] = useState(false);
    const final = latestFinal(view.revisions);
    if (!final) return null;
    const from = final.signedForm;
    const upload = from?.uploadId ? view.eform?.signedUploads?.find((u) => u.id === from.uploadId) : undefined;
    return (
        <section className="req-card sf" aria-label="Dokumen final">
            <h3><FileCheck aria-hidden="true" />Dokumen final <span className="sf-pill">v{final.version}</span></h3>
            {from && (
                <div className="sf-file">
                    <span className="sf-ic"><FileText aria-hidden="true" /></span>
                    <span className="sf-t">
                        <b title={upload && signedFormName(upload)}>{upload ? signedFormName(upload) : `Scan dokumen v${from.version}`}</b>
                        <small>{upload ? `${formOrigin(upload, requesterId)}, ` : ''}{whenText(from.receivedAt)}</small>
                    </span>
                    <button type="button" className="req-btn req-btn--sm" onClick={() => (upload ? setViewing(true) : onViewScan(from.version))}>Lihat scan asli</button>
                </div>
            )}
            <div className="req-btnrow">
                <button type="button" className="req-btn req-btn--sm req-btn--primary req-btn--navy" onClick={() => onDownload(final.version)}><Download aria-hidden="true" />Unduh</button>
                <button type="button" className="req-btn req-btn--sm" onClick={onPrint} disabled={!canPrint}><Printer aria-hidden="true" />Cetak</button>
                {onRepair && <button type="button" className="req-btn req-btn--sm" onClick={onRepair}><Wrench aria-hidden="true" />Perbaiki dokumen</button>}
            </div>
            {viewing && upload && <Viewer ticketId={ticketId} upload={upload} onClose={() => setViewing(false)} />}
        </section>
    );
}

/** The same in the panel: one row that opens the Dokumen tab. */
export function FinalDocumentMini({ view, onOpen }: { view: RequestFlowView; onOpen: () => void }) {
    const final = latestFinal(view.revisions);
    if (!final) return null;
    return (
        <section className="req-card" aria-label="Dokumen final" data-inspector-section="doc">
            <h3><FileCheck aria-hidden="true" />Dokumen final</h3>
            <button type="button" className="req-docmini" onClick={onOpen} aria-label={`Buka dokumen final v${final.version}`}>
                <span className="req-docmini__fi"><FileText aria-hidden="true" /><em>v{final.version}</em></span>
                <span className="req-docmini__txt"><b>{view.eform?.documentNumber || `Dokumen v${final.version}`}</b><span>{whenText(final.createdAt)}</span></span>
                <ChevronRight aria-hidden="true" />
            </button>
        </section>
    );
}

/** Every other signed form of the ticket, newest first: uploaded, taken from the chat, or imported with a signature. */
export function OtherSignedForms({ view, ticketId, requesterId, onViewScan }: { view: RequestFlowView; ticketId: string; requesterId?: string; onViewScan: (version: number) => void }) {
    const [viewing, setViewing] = useState<SignedUploadVersion | null>(null);
    const uploads = view.eform?.signedUploads ?? [];
    const final = view.phase === 'done' ? latestFinal(view.revisions)?.signedForm : undefined;
    const latest = counted(view)[0];
    const redo = latest && NEEDS_NEW.includes(latest.status);
    const shownId = final?.uploadId ?? (redo ? latest.id : signedFormInUse(view)?.id);
    const others = uploads.filter((u) => u.id !== shownId);
    const scan = storedSources(view, requesterId).find((s) => s.kind === 'scan' && s.version !== (final?.kind === 'SCAN' ? final.version : undefined));
    if (others.length === 0 && !scan) return null;
    return (
        <section className="req-card sf" aria-label="Form ber-TTD lainnya">
            <h3>Form ber-TTD lainnya</h3>
            {scan?.kind === 'scan' && (
                <button type="button" className="sf-file" onClick={() => onViewScan(scan.version)} aria-label={`Lihat ${scan.name}`}>
                    <span className="sf-ic"><FileText aria-hidden="true" /></span>
                    <span className="sf-t"><b>{scan.name}</b><small>{scan.meta}</small></span><ChevronRight aria-hidden="true" />
                </button>
            )}
            {others.map((upload) => (
                <FormRow key={upload.id} upload={upload} requesterId={requesterId} off={upload.status === 'DISCARDED' || NEEDS_NEW.includes(upload.status)} label={versionState(upload, false).label} onOpen={() => setViewing(upload)} />
            ))}
            {viewing && <Viewer ticketId={ticketId} upload={viewing} onClose={() => setViewing(null)} />}
        </section>
    );
}

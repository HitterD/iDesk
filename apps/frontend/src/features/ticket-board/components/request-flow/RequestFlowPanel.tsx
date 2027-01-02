import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import api from '@/lib/api';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { AccessCard } from './AccessCard';
import { canEditRequest } from './approvalLabels';
import { DocumentMini, DocumentPane } from './DocumentPane';
import { needsNoSignedForm, type RequestFlowView } from './flowTypes';
import { IctNoteCard } from './IctNoteCard';
import { NasDraftReviewCard } from './NasDraftReviewCard';
import { canEditItems } from './nextStep';
import { NextStepBar, NextStepFloatBar } from './NextStepBar';
import { ProgressCard } from './ProgressCard';
import { RequestFlowDialogs, type RequestPanelDialog } from './RequestFlowDialogs';
import { grantsWithForm, isWithoutRequesterFlow } from './requestFinalStep';
import { RequestItemsCard } from './RequestItemsCard';
import { FinalDocumentCard, FinalDocumentMini, OtherSignedForms, SignedFormCard, SignedFormInput, latestFinal } from './SignedFormCard';
import { useSignedFormUpload } from './signedForm';
import { useDocumentPreview } from './useDocumentPreview';
import { saveResponse } from '@/lib/pdf/downloadFile';
import { printPdfData } from '@/lib/pdf/printPdf';
import { eformFileName } from '@/lib/pdf/eformFileName';
import { flowCalls, useRequestFlow, useRequestFlowAction, type FlowCall } from './useRequestFlow';
import { type Credentials } from './dialogs/CredentialDialog';
import { RequestEditDialog } from './dialogs/RequestEditDialog';
import { ScanViewerDialog } from './dialogs/ScanViewerDialog';
import { UploadSignedFormDialog } from './dialogs/UploadSignedFormDialog';
import { basketFromItems, type BasketLine, type CatalogEntry } from './picker/basket';

interface RequestFlowPanelProps {
    ticketId: string;
    ticketNumber: string;
    ticketTitle?: string;
    requesterId?: string;
    requesterName?: string;
    createdBy?: { id: string; fullName: string } | null;
    slot?: 'bar' | 'float' | 'rail' | 'details' | 'document';
    /** Info tiket panel rendered in the right column of the desktop Rincian tab (`slot="details"`). */
    sideSlot?: React.ReactNode;
    onOpenDocument?: () => void;
    onJumpToBar?: () => void;
    /** The bar sits above a tab that does not scroll with it: the tall draft review card stays on the conversation tab. */
    hideDraftCard?: boolean;
    externalAction?: { kind: 'edit' | 'resolve' } | null;
}

/** Actions that run at once, with no dialog: the endpoint call each one makes. */
function directCall(act: string, ticketId: string, view: RequestFlowView): FlowCall | null {
    switch (act) {
        case 'remind': return flowCalls.remind(ticketId);
        case 'confirm':
        case 'confirmOnBehalf': return flowCalls.confirm(ticketId, { result: 'OK' });
        case 'startInstall': return view.hardware ? flowCalls.startInstall(view.hardware.requestId) : null;
        default: return null;
    }
}

const DIALOG_ACTS: Record<string, RequestPanelDialog> = {
    review: 'review', approve: 'approve', paper: 'signedResolve', procure: 'procure', arrived: 'arrived', schedule: 'schedule', reschedule: 'schedule',
    pickSlot: 'pickSlot', installDone: 'installDone', directHandover: 'directHandover', fulfill: 'fulfill', reportIssue: 'issue', editItems: 'editItems', rejectIT: 'rejectIT',
    cancelReq: 'cancelReq', showCred: 'credentials', docNumber: 'docNumber', reviseSigned: 'reviseSigned',
};

/** Hardware / E-Form ticket: the next-step bar, the progress, the items or access, the document, and every dialog behind a step. */
export function RequestFlowPanel({ ticketId, ticketNumber, ticketTitle = '', requesterId, requesterName = 'Pemohon', createdBy, slot, sideSlot, onOpenDocument, onJumpToBar, hideDraftCard = false, externalAction }: RequestFlowPanelProps) {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { data: view, isLoading, isError } = useRequestFlow(ticketId, true);
    const action = useRequestFlowAction(ticketId);
    const [dialog, setDialog] = useState<RequestPanelDialog>(null);
    const [complete, setComplete] = useState(false);
    const [withoutRequester, setWithoutRequester] = useState(false);
    const [credentials, setCredentials] = useState<Credentials | null>(null);
    const [scanVersion, setScanVersion] = useState<number | null>(null);
    const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
    /** An earlier final version ICT or the requester looks at; null = the one in use. */
    const [oldVersion, setOldVersion] = useState<number | null>(null);
    const picker = useRef<HTMLInputElement>(null);
    const { uploadFiles } = useSignedFormUpload(ticketId);

    useEffect(() => {
        if (!externalAction || !view) return;
        if (externalAction.kind === 'edit') {
            setDialog('editDetails');
            return;
        }
        if (grantsWithForm(view)) {
            setDialog('grant');
        } else if (isWithoutRequesterFlow(view)) {
            setWithoutRequester(true);
            setComplete(false);
            setDialog(view.kind === 'HARDWARE' ? 'installDone' : 'fulfill');
        } else if (view.phase === 'install' || view.phase === 'fulfill') {
            setWithoutRequester(false);
            setComplete(true);
            setDialog(view.phase === 'install' ? 'installDone' : 'fulfill');
        }
    }, [externalAction]);

    const isIt = view?.viewerRoleInFlow === 'ICT';
    // The server refuses a new number once the request has ended.
    const canEditNumber = isIt && view?.phase !== 'done' && view?.phase !== 'rejected';
    const preview = useDocumentPreview(ticketId, oldVersion ?? view?.documentVersion, slot === 'document');

    const catalog = useQuery<CatalogEntry[]>({
        queryKey: ['request-flow', 'catalog'],
        enabled: dialog === 'editItems' || dialog === 'reviewItems' || (dialog === 'editDetails' || dialog === 'reviewDetails') && view?.kind === 'HARDWARE',
        queryFn: async () => ((await api.get('/hardware-requests/catalog', { params: { includeInactive: 'false' } })).data?.data ?? []) as CatalogEntry[],
    });

    const showBar = !slot || slot === 'bar';
    const showFloat = slot === 'float';
    const showCards = !slot || slot === 'rail';
    const showDetails = slot === 'details';
    if (isLoading) return slot === 'bar' || slot === 'float' ? null : (
        <>
            <div className="req-card" aria-busy="true">Memuat…</div>
            {showDetails && sideSlot}
        </>
    );
    if (isError || !view) return slot === 'rail' || slot === 'float' ? null : (
        <>
            <div className="req-card" role="alert">Gagal memuat alur permintaan. Muat ulang halaman.</div>
            {showDetails && sideSlot}
        </>
    );

    const send = (call: FlowCall) => action.mutateAsync(call);
    const sendNumber = async (value: string) => {
        const result = (await send(flowCalls.documentNumber(ticketId, value))) as { signedFormStale?: boolean };
        if (result?.signedFormStale) toast.warning('Nomor diubah. Form ber-TTD yang sudah diunggah masih memakai nomor lama, minta pemohon menandatangani ulang.');
    };
    const close = () => { setDialog(null); setComplete(false); setWithoutRequester(false); };
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId, 'eform-requests'] });
        void queryClient.invalidateQueries({ queryKey: ['tickets'] });
        void queryClient.invalidateQueries({ queryKey: ['my-tickets'] });
    };
    // Printed and signed, or an older request that got a paper form after all: the signed form has its own card.
    const hasPaperForm = view.kind === 'EFORM' && (view.eform?.approvalMode === 'PAPER_UPLOAD' || Boolean(view.eform?.signedUploads?.length));
    // Every finished e-form with a wet signature, also one from before the final document was made from the signed form.
    const isFinal = view.phase === 'done' && view.kind === 'EFORM' && view.eform?.formType !== 'SYNOLOGY_NAS' && Boolean(latestFinal(view.revisions));
    const openDocument = onOpenDocument ?? (() => void openPdf(view.documentVersion));
    const openPdf = async (version: number) => {
        try {
            const response = await api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' });
            saveResponse(response, view.kind === 'EFORM'
                ? eformFileName({ formType: view.eform?.formType ?? '', number: view.eform?.documentNumber || ticketNumber, requesterName, version })
                : `${ticketNumber}_v${version}.pdf`);
        } catch (err) { toast.error(getApiErrorMessage(err, 'Gagal mengunduh dokumen')); }
    };
    const printDocument = () => {
        if (preview.data) void printPdfData(preview.data).catch(() => toast.error('Gagal mencetak dokumen'));
    };

    const onAct = (act: string) => {
        if (act === 'editDetails') { setDialog('editDetails'); return; }
        if (act === 'resolveWithoutRequester') {
            setWithoutRequester(true);
            setComplete(false);
            setDialog(view.kind === 'HARDWARE' ? 'installDone' : 'fulfill');
            return;
        }
        if (act === 'renew') { navigate(`/client/create?type=eform&renewFrom=${ticketId}`); return; }
        if (act === 'tabDoc') {
            if (onOpenDocument) onOpenDocument();
            else document.getElementById('request-document')?.scrollIntoView({ behavior: 'smooth' });
            return;
        }
        if (act === 'uploadSigned') { setUploadDialogOpen(true); return; }
        if (act === 'downloadForm') { void openPdf(view.documentVersion); return; }
        if (act === 'printForm') {
            void api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: view.documentVersion }, responseType: 'arraybuffer' })
                .then((res) => printPdfData(res.data as ArrayBuffer)).catch((err) => toast.error(getApiErrorMessage(err, 'Gagal mencetak form')));
            return;
        }
        if (act === 'showCred') {
            void api.get(`/request-flow/${ticketId}/credentials`).then((res) => { setCredentials(res.data as Credentials); setDialog('credentials'); })
                .catch((err) => toast.error(getApiErrorMessage(err, 'Gagal membuka kredensial')));
            return;
        }
        const call = directCall(act, ticketId, view);
        if (call) {
            void send(call).then(() => toast.success('Tersimpan')).catch((err) => toast.error(getApiErrorMessage(err, 'Gagal menyimpan')));
            return;
        }
        if (DIALOG_ACTS[act]) {
            setComplete(false);
            setWithoutRequester(false);
            setDialog((act === 'fulfill' || act === 'paper') && grantsWithForm(view) ? 'grant' : DIALOG_ACTS[act]);
        }
    };

    const items = view.hardware?.items ?? [];
    const basket: BasketLine[] = basketFromItems(items);

    const filer = view.createdBy ?? createdBy ?? null;
    const isDelegatedTicket = Boolean(filer && filer.fullName && filer.id !== requesterId);
    const countedUpload = view.eform?.signedUploads?.find((u) => u.status !== 'DISCARDED') ?? null;

    return (
        <div className={`req-panel${slot ? ` req-panel--${slot}` : ''}`}>
            {(showBar || showFloat) && view.eform?.canChangeSignedForm && <SignedFormInput inputRef={picker} label="Upload form ber-TTD" onFiles={(files) => { void uploadFiles(files).catch(() => undefined); }} />}
            {showBar && isDelegatedTicket && filer && (
                <p className="req-delegation-line" role="status">
                    Dibuat oleh {filer.fullName} untuk {requesterName}.
                    {countedUpload?.uploadedByName ? ` Form ber-TTD diunggah oleh ${countedUpload.uploadedByName}.` : ''}
                </p>
            )}
            {showFloat && <NextStepFloatBar view={view} onAct={onAct} onJumpToBar={onJumpToBar} />}
            {showBar && (
                <NextStepBar
                    view={view}
                    onAct={onAct}
                    onOpenDocument={openDocument}
                />
            )}
            {showBar && !hideDraftCard && view.kind === 'EFORM' && view.phase === 'draft' && view.eform?.formType === 'SYNOLOGY_NAS' && (
                <NasDraftReviewCard
                    view={view}
                    requesterName={requesterName}
                    onEdit={canEditRequest(view) ? () => setDialog('editDetails') : undefined}
                    onSubmit={async (payload) => {
                        try {
                            await send(flowCalls.submitNasDraft(ticketId, payload));
                            toast.success('Pengajuan Synology NAS dikirim ke tim ICT');
                            refresh();
                            void queryClient.invalidateQueries({ queryKey: ['action-items'] });
                        } catch (err) {
                            // The draft may have changed or ended meanwhile: show what it is now.
                            refresh();
                            throw new Error(getApiErrorMessage(err, 'Gagal mengirim pengajuan Synology NAS'));
                        }
                    }}
                />
            )}
            {(dialog === 'editDetails' || dialog === 'reviewDetails') && canEditRequest(view) && (
                <RequestEditDialog view={view} ticketId={ticketId} ticketNumber={ticketNumber} ticketTitle={ticketTitle} catalog={catalog.data ?? []} onClose={dialog === 'reviewDetails' ? () => setDialog('review') : close}
                    onSave={(kind, payload) => api.put(`/request-flow/${ticketId}/details/${kind}`, payload).then(() => refresh())} />
            )}
            {showCards && (
                <div className="req-panel__cards">
                    <ProgressCard view={view} />
                    {view.hardware && <RequestItemsCard items={view.hardware.items} assets={view.hardware.assets} onEdit={canEditItems(view) ? () => setDialog('editItems') : undefined} />}
                    {isFinal ? <FinalDocumentMini view={view} onOpen={openDocument} /> : hasPaperForm && <SignedFormCard view={view} ticketId={ticketId} requesterId={requesterId} onDownload={() => void openPdf(view.documentVersion)} onPrint={() => onAct('printForm')} />}
                    {view.eform && <AccessCard eform={view.eform} onEditNumber={canEditNumber ? () => setDialog('docNumber') : undefined} />}
                    {!hasPaperForm && !isFinal && <DocumentMini revisions={view.revisions} onOpen={openDocument} />}
                </div>
            )}
            {showDetails && (
                <div className="req-details-grid">
                    <div className="req-details-col">
                        {view.eform && <AccessCard eform={view.eform} onEditNumber={canEditNumber ? () => setDialog('docNumber') : undefined} />}
                        {view.hardware && <RequestItemsCard items={view.hardware.items} assets={view.hardware.assets} onEdit={canEditItems(view) ? () => setDialog('editItems') : undefined} />}
                        {isFinal ? <FinalDocumentMini view={view} onOpen={openDocument} /> : hasPaperForm && <SignedFormCard view={view} ticketId={ticketId} requesterId={requesterId} onDownload={() => void openPdf(view.documentVersion)} onPrint={() => onAct('printForm')} />}
                        {!hasPaperForm && !isFinal && <DocumentMini revisions={view.revisions} onOpen={openDocument} />}
                    </div>
                    <div className="req-details-col">
                        <ProgressCard view={view} />
                        {sideSlot}
                    </div>
                </div>
            )}
            {slot === 'document' && (
                <DocumentPane revisions={view.revisions} previewData={preview.data} previewError={preview.error} onPrint={printDocument} onDownload={(v) => void openPdf(v)}
                    onViewScan={setScanVersion}
                    showActions={!isFinal} onRetry={preview.retry}
                    finals={isFinal ? { shown: oldVersion, onShow: setOldVersion } : undefined}
                    actionsTitle={view.eform?.approvalMode === 'PAPER_UPLOAD' && !needsNoSignedForm(view) ? 'Form untuk ditandatangani' : undefined}
                    note={view.eform?.ictNote ? <IctNoteCard note={view.eform.ictNote} placement="doc" /> : undefined}
                    form={(isFinal || hasPaperForm) && (
                        <>
                            {isFinal
                                ? <FinalDocumentCard view={view} ticketId={ticketId} requesterId={requesterId} canPrint={Boolean(preview.data)} onDownload={(v) => void openPdf(v)} onPrint={oldVersion === null ? printDocument : () => onAct('printForm')} onViewScan={setScanVersion}
                                    onRepair={view.eform?.canRepairDocument ? () => { setOldVersion(null); setDialog('repair'); } : undefined} />
                                : <SignedFormCard view={view} ticketId={ticketId} requesterId={requesterId} onDownload={() => void openPdf(view.documentVersion)} onPrint={() => onAct('printForm')} />}
                            <OtherSignedForms view={view} ticketId={ticketId} requesterId={requesterId} onViewScan={setScanVersion} />
                        </>
                    )}
                    onImport={isIt && (view.phase === 'appr_mgr' || view.phase === 'appr_gm') ? () => onAct('paper') : undefined} />
            )}
            {scanVersion !== null && <ScanViewerDialog ticketId={ticketId} version={scanVersion} onClose={() => setScanVersion(null)} />}
            {uploadDialogOpen && (
                <UploadSignedFormDialog
                    open
                    isReupload={Boolean(countedUpload)}
                    formType={view.eform?.formType}
                    signerRuleVersion={view.signerRuleVersion ?? null}
                    signerPolicy={view.signerPolicy ?? null}
                    onClose={() => setUploadDialogOpen(false)}
                    onSubmit={uploadFiles}
                />
            )}
            <RequestFlowDialogs
                dialog={dialog} setDialog={setDialog} close={close} view={view} ticketId={ticketId} ticketNumber={ticketNumber}
                requesterId={requesterId} requesterName={requesterName} complete={complete} withoutRequester={withoutRequester}
                credentials={credentials} catalog={catalog.data ?? []} basket={basket} canEdit={canEditRequest(view)}
                send={send} sendNumber={sendNumber} openPdf={openPdf} refresh={refresh}
            />
        </div>
    );
}

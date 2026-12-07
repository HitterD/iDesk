import { canEditRequest, flowApprovalLabels } from './approvalLabels';
import { RequestEditDialog } from './dialogs/RequestEditDialog';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { ScheduleProposeModal } from '@/features/hardware-request/components/scheduling/ScheduleProposeModal';
import { SlotPickerModal } from '@/features/hardware-request/components/scheduling/SlotPickerModal';
import type { HardwareRequestItem, InstallationSchedule } from '@/features/hardware-request/types';
import { AccessCard } from './AccessCard';
import { DocumentMini, DocumentPane } from './DocumentPane';
import { printPreview, useDocumentPreview } from './useDocumentPreview';
import type { RequestFlowView } from './flowTypes';
import { canEditItems } from './nextStep';
import { NextStepBar, NextStepFloatBar } from './NextStepBar';
import { ProgressCard } from './ProgressCard';
import { RequestItemsCard } from './RequestItemsCard';
import { flowCalls, useRequestFlow, useRequestFlowAction, type FlowCall } from './useRequestFlow';
import { readQrInBrowser } from './qrReader';
import { ApprovalDialog } from './dialogs/ApprovalDialog';
import { ArrivalDialog } from './dialogs/ArrivalDialog';
import { CredentialDialog, type Credentials } from './dialogs/CredentialDialog';
import { DocNumberDialog } from './dialogs/DocNumberDialog';
import { EditItemsDialog } from './dialogs/EditItemsDialog';
import { FulfillDialog } from './dialogs/FulfillDialog';
import { InstallDoneDialog } from './dialogs/InstallDoneDialog';
import { IssueDialog } from './dialogs/IssueDialog';
import { PaperSignDialog } from './dialogs/PaperSignDialog';
import { ProcurementDialog } from './dialogs/ProcurementDialog';
import { ReviewDialog } from './dialogs/ReviewDialog';
import { RejectDialog } from './dialogs/RejectDialog';
import { UploadSignedFormDialog } from './dialogs/UploadSignedFormDialog';
import { ReviseSignedFormDialog } from './dialogs/ReviseSignedFormDialog';
import { basketFromItems, type BasketLine, type CatalogEntry } from './picker/basket';

interface RequestFlowPanelProps {
    ticketId: string;
    ticketNumber: string;
    ticketTitle?: string;
    requesterId?: string;
    requesterName?: string;
    /**
     * Where this instance sits (mockup ticket-unify): `bar` = the next-step bar above the conversation (it also owns the
     * dialogs), `float` = zero-height floating CTA/status pill when `.sbar` scrolled out on short viewports,
     * `rail` = the progress / items / document cards in the right inspector. Omitted = both, stacked.
     */
    slot?: 'bar' | 'float' | 'rail' | 'details' | 'document';
    onOpenDocument?: () => void;
    onJumpToBar?: () => void;
    externalAction?: { kind: 'edit' | 'resolve' } | null;
}

type Dialog =
    | 'editDetails' | 'reviewDetails'
    | 'review' | 'approve' | 'paper' | 'procure' | 'arrived' | 'schedule' | 'pickSlot' | 'installDone' | 'directHandover' | 'fulfill' | 'issue'
    | 'uploadSigned' | 'reviseSigned'
    | 'editItems' | 'reviewItems' | 'docNumber' | 'credentials' | 'rejectIT' | 'cancelReq' | null;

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

const DIALOG_ACTS: Record<string, Dialog> = {
    review: 'review', approve: 'approve', paper: 'paper', procure: 'procure', arrived: 'arrived', schedule: 'schedule', reschedule: 'schedule',
    pickSlot: 'pickSlot', installDone: 'installDone', directHandover: 'directHandover', fulfill: 'fulfill', reportIssue: 'issue', editItems: 'editItems', rejectIT: 'rejectIT',
    cancelReq: 'cancelReq', showCred: 'credentials', docNumber: 'docNumber', uploadSigned: 'uploadSigned', reviseSigned: 'reviseSigned',
};

/** Hardware / E-Form ticket: the next-step bar, the progress, the items or access, the document, and every dialog behind a step. */
export function RequestFlowPanel({ ticketId, ticketNumber, ticketTitle = "", requesterId, requesterName = 'Pemohon', slot, onOpenDocument, onJumpToBar, externalAction }: RequestFlowPanelProps) {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { data: view, isLoading, isError } = useRequestFlow(ticketId, true);
    const action = useRequestFlowAction(ticketId);
    const [dialog, setDialog] = useState<Dialog>(null);
    const [complete, setComplete] = useState(false);
    useEffect(() => {
        if (!externalAction || !view) return;
        if (externalAction.kind === 'edit') setDialog('editDetails');
        else if (view.phase === 'install' || view.phase === 'fulfill') {
            setComplete(true);
            setDialog(view.phase === 'install' ? 'installDone' : 'fulfill');
        }
    }, [externalAction]);
    const [credentials, setCredentials] = useState<Credentials | null>(null);
    const hardwareId = view?.hardware?.requestId ?? '';
    const isIt = view?.viewerRoleInFlow === 'ICT';

    const preview = useDocumentPreview(ticketId, view?.documentVersion, slot === 'document');

    const catalog = useQuery<CatalogEntry[]>({
        queryKey: ['request-flow', 'catalog'],
        enabled: dialog === 'editItems' || dialog === 'reviewItems' || (dialog === 'editDetails' || dialog === 'reviewDetails') && view?.kind === 'HARDWARE',
        queryFn: async () => ((await api.get('/hardware-requests/catalog', { params: { includeInactive: 'false' } })).data?.data ?? []) as CatalogEntry[],
    });

    const showBar = !slot || slot === 'bar';
    const showFloat = slot === 'float';
    const showCards = !slot || slot === 'rail' || slot === 'details';
    if (isLoading) return slot === 'bar' || slot === 'float' ? null : <div className="req-card" aria-busy="true">Memuat…</div>;
    if (isError || !view) return slot === 'rail' || slot === 'float' ? null : <div className="req-card" role="alert">Gagal memuat alur permintaan. Muat ulang halaman.</div>;

    const send = (call: FlowCall) => action.mutateAsync(call);
    const sendNumber = async (value: string) => {
        const result = (await send(flowCalls.documentNumber(ticketId, value))) as { signedFormStale?: boolean };
        if (result?.signedFormStale) toast.warning('Nomor diubah. Form ber-TTD yang sudah diunggah masih memakai nomor lama, minta pemohon menandatangani ulang.');
    };
    const close = () => { setDialog(null); setComplete(false); };
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId] });
        void queryClient.invalidateQueries({ queryKey: ['ticket', ticketId, 'eform-requests'] });
        void queryClient.invalidateQueries({ queryKey: ['tickets'] });
        void queryClient.invalidateQueries({ queryKey: ['my-tickets'] });
    };
    const paperUploadMode = view.kind === 'EFORM' && view.eform?.approvalMode === 'PAPER_UPLOAD';
    const latestUpload = view.eform?.signedUploads?.[0];
    const hasRevisionRequested = latestUpload?.status === 'REVISION_REQUESTED';
    const openPdf = async (version: number) => {
        try {
            const response = await api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' });
            const url = URL.createObjectURL(response.data as Blob);
            window.open(url, '_blank', 'noopener');
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (err) { toast.error(getApiErrorMessage(err, 'Gagal mengunduh dokumen')); }
    };

    const onAct = (act: string) => {
        if (act === 'editDetails') { setDialog('editDetails'); return; }
        if (act === 'renew') { navigate(`/client/create?type=eform&renewFrom=${ticketId}`); return; }
        if (act === 'tabDoc') {
            if (onOpenDocument) onOpenDocument();
            else document.getElementById('request-document')?.scrollIntoView({ behavior: 'smooth' });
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
        if (DIALOG_ACTS[act]) setDialog(DIALOG_ACTS[act]);
    };

    const items = view.hardware?.items ?? [];
    const flowItems = items.map((i) => ({ id: i.id, name: i.name, recipient: i.recipient, deliveryStatus: i.deliveryStatus, procurementDecision: i.procurementDecision, quantity: 1 }));
    const basket: BasketLine[] = basketFromItems(items);
    // After an issue IT comes back: the units that already have an asset keep it and need no new code.
    const installedIds = new Set((view.hardware?.assets ?? []).map((asset) => asset.itemId));
    const schedule = view.hardware?.schedule ?? null;
    const arrivedItems = items.filter((i) => i.deliveryStatus === 'ARRIVED') as unknown as HardwareRequestItem[];
    const scheduleRow = schedule ? ({
        id: schedule.id, requestId: hardwareId, proposedSlots: schedule.slots, status: schedule.status, rescheduleCount: schedule.resched,
        technicianId: '', proposedBy: '', confirmedBy: null, locationDetail: null, startedAt: null, completedAt: null,
    } as unknown as InstallationSchedule) : null;

    const paperUploadWarning = paperUploadMode && view.viewerRoleInFlow === 'REQUESTER' && view.phase === 'upload'
        ? (hasRevisionRequested
            ? `IT meminta revisi${latestUpload?.revisionReason ? ` (${latestUpload.revisionReason})` : ''}: unggah form yang sudah diperbaiki.`
            : 'Cetak form, mintakan tanda tangan atasan, lalu unggah di sini. Bisa kapan saja.')
        : null;

    return (
        <div className={`req-panel${slot ? ` req-panel--${slot}` : ''}`}>
            {showFloat && (
                <NextStepFloatBar view={view} onAct={onAct} onJumpToBar={onJumpToBar} />
            )}
            {showBar && (
                <NextStepBar
                    view={view}
                    onAct={onAct}
                    onOpenDocument={onOpenDocument ?? (() => void openPdf(view.documentVersion))}
                    paperUploadWarning={paperUploadWarning}
                />
            )}
            {(dialog === 'editDetails' || dialog === 'reviewDetails') && canEditRequest(view) && <RequestEditDialog view={view} ticketId={ticketId} ticketNumber={ticketNumber} ticketTitle={ticketTitle} catalog={catalog.data ?? []} onClose={dialog === 'reviewDetails' ? () => setDialog('review') : close}
                onSave={(kind, payload) => api.put(`/request-flow/${ticketId}/details/${kind}`, payload).then(() => refresh())} />}
            {showCards && (
                <div className="req-panel__cards">
                    <ProgressCard view={view} />
                    {view.hardware && <RequestItemsCard items={view.hardware.items} assets={view.hardware.assets} onEdit={canEditItems(view) ? () => setDialog('editItems') : undefined} />}
                    {view.eform && <AccessCard eform={view.eform} onEditNumber={isIt ? () => setDialog('docNumber') : undefined} />}
                    <DocumentMini revisions={view.revisions} onOpen={onOpenDocument ?? (() => void openPdf(view.documentVersion))} />
                </div>
            )}

            {slot === 'document' && (
                <DocumentPane revisions={view.revisions} previewUrl={preview.url} previewError={preview.error} onPrint={printPreview} onDownload={(v) => void openPdf(v)}
                    onImport={isIt && (view.phase === 'appr_mgr' || view.phase === 'appr_gm') ? () => setDialog('paper') : undefined} />
            )}

            {(dialog === 'review' || dialog === 'reviewItems' || dialog === 'reviewDetails') && (
                <ReviewDialog
                    key={`${view.documentVersion}-${view.managerId ?? ''}-${view.approvals?.find((a) => a.role === 'MANAGER')?.signed ? 'ms' : 'mu'}`}
                    open={dialog === 'review'} onClose={close}
                    onEditItems={canEditRequest(view) ? () => setDialog('reviewDetails') : undefined}
                    labels={flowApprovalLabels(view)} isHardware={view.kind === 'HARDWARE'}
                    proposedManagerId={view.managerId} initialRoute={view.route} initialGmId={view.gmId}
                    initialHardwareSource={view.hardwareSource}
                    signedManager={Boolean(view.approvals?.find((a) => a.role === 'MANAGER')?.signed)}
                    signedGm={Boolean(view.approvals?.find((a) => a.role === 'GM')?.signed)}
                    requesterId={requesterId}
                    onSubmit={(payload) => send(flowCalls.review(ticketId, payload))} />
            )}
            {dialog === 'approve' && (
                <ApprovalDialog open onClose={close} signerName={user?.fullName ?? ''} requesterName={requesterName} title={ticketNumber}
                    summary={view.hardware ? items.map((i) => `${i.name}${i.recipient ? ` — ${i.recipient}` : ''}`) : [`Akses ${view.eform?.formType ?? ''} (${view.eform?.documentNumber ?? ''})`]}
                    onSubmit={(payload) => send(flowCalls.decision(ticketId, payload))} />
            )}
            {dialog === 'paper' && (
                <PaperSignDialog open onClose={close} ticketNumber={ticketNumber} version={view.documentVersion} onDownload={() => void openPdf(view.documentVersion)}
                    readQr={readQrInBrowser}
                    onSubmit={(file, qr) => {
                        const form = new FormData();
                        form.append('file', file);
                        form.append('qr', qr);
                        return api.post(`/request-flow/${ticketId}/paper-sign`, form).then(refresh);
                    }} />
            )}
            {dialog === 'procure' && <ProcurementDialog open onClose={close} items={items.filter((i) => !i.procurementDecision)} onSubmit={(payload) => send(flowCalls.procure(ticketId, payload))} />}
            {dialog === 'arrived' && <ArrivalDialog open onClose={close} items={items} onSubmit={(payload) => send(flowCalls.arrivals(ticketId, payload))} />}
            {dialog === 'installDone' && (
                <InstallDoneDialog open onClose={close} signerName={user?.fullName ?? ''} complete={complete}
                    items={flowItems.filter((i) => i.deliveryStatus === 'ARRIVED' && !installedIds.has(i.id))} onSubmit={(payload) => send(flowCalls.installDone(ticketId, { ...payload, ...(complete ? { complete: true } : {}) }))} />
            )}
            {dialog === 'directHandover' && (
                <InstallDoneDialog open directHandover onClose={close} signerName={user?.fullName ?? ''}
                    items={flowItems.filter((i) => i.deliveryStatus === 'ARRIVED' && !installedIds.has(i.id))}
                    onSubmit={(payload) => send(flowCalls.installDone(ticketId, payload))} />
            )}
            {dialog === 'fulfill' && (
                <FulfillDialog
                    open
                    onClose={close}
                    signerName={user?.fullName ?? ''}
                    formType={view.eform?.formType ?? ''}
                    endDate={view.eform?.endDate}
                    approvalMode={view.eform?.approvalMode}
                    complete={complete}
                    onSubmit={(payload) => send(flowCalls.fulfill(ticketId, { ...payload, ...(complete ? { complete: true } : {}) })).then(refresh)}
                />
            )}
            {dialog === 'uploadSigned' && (
                <UploadSignedFormDialog
                    open
                    onClose={close}
                    formType={view.eform?.formType}
                    isReupload={Boolean(view.eform?.signedUploads?.length)}
                    onSubmit={async (files) => {
                        const fd = new FormData();
                        files.forEach((f) => fd.append('files', f));
                        await api.post(`/request-flow/${ticketId}/signed-form`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                        toast.success('Form ber-TTD berhasil diunggah');
                        refresh();
                    }}
                />
            )}
            {dialog === 'reviseSigned' && (
                <ReviseSignedFormDialog
                    open
                    onClose={close}
                    onSubmit={async (reason) => {
                        await api.post(`/request-flow/${ticketId}/signed-form/revise`, { reason });
                        toast.success('Permintaan revisi dikirim ke pemohon');
                        refresh();
                    }}
                />
            )}
            {dialog === 'issue' && <IssueDialog open onClose={close} kind={view.kind} onSubmit={(note) => send(flowCalls.confirm(ticketId, { result: 'ISSUE', note }))} />}
            {(dialog === 'editItems' || dialog === 'reviewItems') && (
                <EditItemsDialog open onClose={dialog === 'reviewItems' ? () => setDialog('review') : close} catalog={catalog.data ?? []} initial={basket} onSubmit={(payload) => send(flowCalls.editItems(ticketId, payload))} />
            )}
            {dialog === 'docNumber' && <DocNumberDialog open onClose={close} current={view.eform?.documentNumber ?? view.hardware?.requestNumber ?? ''} signedUploaded={Boolean(view.eform?.signedUploads?.length)} onSubmit={(value) => sendNumber(value)} />}
            {dialog === 'credentials' && credentials && <CredentialDialog open onClose={close} credentials={credentials} />}
            {dialog === 'rejectIT' && <RejectDialog open onClose={close} title="Tolak permintaan" onSubmit={(reason) => send(flowCalls.rejectByIt(ticketId, reason))} />}
            {dialog === 'cancelReq' && <RejectDialog open onClose={close} title="Batalkan permintaan" confirmLabel="Batalkan permintaan" onSubmit={() => send(flowCalls.cancel(ticketId))} noReason />}
            {dialog === 'schedule' && (
                <ScheduleProposeModal open onOpenChange={(open) => { if (!open) { close(); refresh(); } }} requestId={hardwareId} arrivedItems={arrivedItems} />
            )}
            {dialog === 'pickSlot' && scheduleRow && (
                <SlotPickerModal open onOpenChange={(open) => { if (!open) { close(); refresh(); } }} requestId={hardwareId} schedule={scheduleRow} />
            )}
        </div>
    );
}

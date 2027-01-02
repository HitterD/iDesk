import api from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/stores/useAuth';
import { ScheduleProposeModal } from '@/features/hardware-request/components/scheduling/ScheduleProposeModal';
import { SlotPickerModal } from '@/features/hardware-request/components/scheduling/SlotPickerModal';
import type { HardwareRequestItem, InstallationSchedule } from '@/features/hardware-request/types';
import { flowApprovalLabels } from './approvalLabels';
import type { RequestFlowView } from './flowTypes';
import type { BasketLine, CatalogEntry } from './picker/basket';
import { flowCalls, type FlowCall } from './useRequestFlow';
import { ApprovalDialog } from './dialogs/ApprovalDialog';
import { ArrivalDialog } from './dialogs/ArrivalDialog';
import { isVpn } from './dialogs/accessData';
import { CredentialDialog, type Credentials } from './dialogs/CredentialDialog';
import { DocNumberDialog } from './dialogs/DocNumberDialog';
import { EditItemsDialog } from './dialogs/EditItemsDialog';
import { FulfillDialog } from './dialogs/FulfillDialog';
import { GrantAccessContainer } from './dialogs/GrantAccessContainer';
import { InstallDoneDialog } from './dialogs/InstallDoneDialog';
import { IssueDialog } from './dialogs/IssueDialog';
import { ProcurementDialog } from './dialogs/ProcurementDialog';
import { RejectDialog } from './dialogs/RejectDialog';
import { ReviewDialog } from './dialogs/ReviewDialog';
import { SignedFormResolveContainer } from './dialogs/SignedFormResolveContainer';
import { ReviseSignedFormDialog } from './dialogs/ReviseSignedFormDialog';

export type RequestPanelDialog =
    | 'editDetails' | 'reviewDetails'
    | 'review' | 'approve' | 'procure' | 'arrived' | 'schedule' | 'pickSlot' | 'installDone' | 'directHandover' | 'fulfill' | 'grant' | 'repair' | 'issue'
    | 'reviseSigned' | 'signedResolve'
    | 'editItems' | 'reviewItems' | 'docNumber' | 'credentials' | 'rejectIT' | 'cancelReq' | null;

interface RequestFlowDialogsProps {
    dialog: RequestPanelDialog;
    setDialog: (d: RequestPanelDialog) => void;
    close: () => void;
    view: RequestFlowView;
    ticketId: string;
    ticketNumber: string;
    requesterId?: string;
    requesterName: string;
    complete: boolean;
    withoutRequester: boolean;
    credentials: Credentials | null;
    catalog: CatalogEntry[];
    basket: BasketLine[];
    canEdit: boolean;
    send: (call: FlowCall) => Promise<unknown>;
    sendNumber: (value: string) => Promise<void>;
    openPdf: (version: number) => Promise<void>;
    refresh: () => void;
}

export function RequestFlowDialogs({
    dialog, setDialog, close, view, ticketId, ticketNumber, requesterId, requesterName,
    complete, withoutRequester, credentials, catalog, basket, canEdit, send, sendNumber, openPdf, refresh,
}: RequestFlowDialogsProps) {
    const { user } = useAuth();
    const hardwareId = view.hardware?.requestId ?? '';
    const items = view.hardware?.items ?? [];
    const flowItems = items.map((i) => ({ id: i.id, name: i.name, recipient: i.recipient, assetTracked: i.assetTracked, codeWaivable: i.codeWaivable, deliveryStatus: i.deliveryStatus, procurementDecision: i.procurementDecision, quantity: 1 }));
    const installedIds = new Set((view.hardware?.assets ?? []).map((asset) => asset.itemId));
    const readyItems = flowItems.filter((i) => i.deliveryStatus === 'ARRIVED' && !installedIds.has(i.id));
    const schedule = view.hardware?.schedule ?? null;
    const arrivedItems = items.filter((i) => i.deliveryStatus === 'ARRIVED') as unknown as HardwareRequestItem[];
    const scheduleRow = schedule ? ({
        id: schedule.id, requestId: hardwareId, proposedSlots: schedule.slots, status: schedule.status, rescheduleCount: schedule.resched,
        technicianId: '', proposedBy: '', confirmedBy: null, locationDetail: null, startedAt: null, completedAt: null,
    } as unknown as InstallationSchedule) : null;

    return (
        <>
            {(dialog === 'review' || dialog === 'reviewItems' || dialog === 'reviewDetails') && (
                <ReviewDialog
                    key={`${view.documentVersion}-${view.managerId ?? ''}-${view.approvals?.find((a) => a.role === 'MANAGER')?.signed ? 'ms' : 'mu'}`}
                    open={dialog === 'review'} onClose={close}
                    onEditItems={canEdit ? () => setDialog('reviewDetails') : undefined}
                    labels={flowApprovalLabels(view)} isHardware={view.kind === 'HARDWARE'}
                    proposedManagerId={view.managerId} initialRoute={view.route} initialGmId={view.gmId}
                    initialHardwareSource={view.hardwareSource}
                    signedManager={Boolean(view.approvals?.find((a) => a.role === 'MANAGER')?.signed)}
                    signedGm={Boolean(view.approvals?.find((a) => a.role === 'GM')?.signed)}
                    requesterId={requesterId} ticketId={ticketId}
                    requesterPicks={{
                        manager: view.managerId ? undefined : view.approvals?.find((a) => a.role === 'MANAGER')?.name,
                        gm: view.gmId ? undefined : view.approvals?.find((a) => a.role === 'GM')?.name,
                    }}
                    onSubmit={(payload) => send(flowCalls.review(ticketId, payload))} />
            )}
            {dialog === 'approve' && (
                <ApprovalDialog open onClose={close} signerName={user?.fullName ?? ''} requesterName={requesterName} title={ticketNumber}
                    summary={view.hardware ? items.map((i) => `${i.name}${i.recipient ? ` — ${i.recipient}` : ''}`) : [`Akses ${view.eform?.formType ?? ''} (${view.eform?.documentNumber ?? ''})`]}
                    onSubmit={(payload) => send(flowCalls.decision(ticketId, payload))} />
            )}
            {dialog === 'signedResolve' && (
                <SignedFormResolveContainer view={view} ticketId={ticketId} ticketNumber={ticketNumber} requesterId={requesterId} onClose={close} refresh={refresh} />
            )}
            {dialog === 'procure' && <ProcurementDialog open onClose={close} items={items.filter((i) => !i.procurementDecision)} onSubmit={(payload) => send(flowCalls.procure(ticketId, payload))} />}
            {dialog === 'arrived' && <ArrivalDialog open onClose={close} items={items} onSubmit={(payload) => send(flowCalls.arrivals(ticketId, payload))} />}
            {dialog === 'installDone' && (
                <InstallDoneDialog open onClose={close} signerName={user?.fullName ?? ''} complete={complete} withoutRequester={withoutRequester}
                    items={readyItems}
                    onSubmit={(payload) => send(flowCalls.installDone(ticketId, { ...payload, ...(withoutRequester ? { withoutRequester: true } : complete ? { complete: true } : {}) }))} />
            )}
            {dialog === 'directHandover' && (
                <InstallDoneDialog open directHandover onClose={close} signerName={user?.fullName ?? ''}
                    items={readyItems}
                    onSubmit={(payload) => send(flowCalls.installDone(ticketId, payload))} />
            )}
            {(dialog === 'grant' || dialog === 'repair') && (
                <GrantAccessContainer
                    repair={dialog === 'repair'}
                    view={view}
                    ticketId={ticketId}
                    ticketNumber={ticketNumber}
                    requesterId={requesterId}
                    onRequestRevision={dialog === 'grant' ? () => setDialog('reviseSigned') : undefined}
                    onClose={close}
                    onDone={() => { refresh(); close(); }}
                />
            )}
            {dialog === 'fulfill' && (
                <FulfillDialog
                    open onClose={close} signerName={user?.fullName ?? ''} formType={view.eform?.formType ?? ''}
                    startDate={view.eform?.startDate} endDate={view.eform?.endDate} approvalMode={view.eform?.approvalMode} issue={view.accessIssue} complete={complete} withoutRequester={withoutRequester}
                    onSubmit={(payload) => send(flowCalls.fulfill(ticketId, { ...payload, ...(withoutRequester ? { withoutRequester: true } : complete ? { complete: true } : {}) })).then(refresh)}
                />
            )}
            {dialog === 'reviseSigned' && (
                <ReviseSignedFormDialog
                    open onClose={close}
                    onSubmit={async (reason) => {
                        await api.post(`/request-flow/${ticketId}/signed-form/revise`, { reason });
                        toast.success('Permintaan revisi dikirim ke pemohon');
                        refresh();
                    }}
                />
            )}
            {dialog === 'issue' && <IssueDialog open onClose={close} kind={view.kind} onSubmit={(note) => send(flowCalls.confirm(ticketId, { result: 'ISSUE', note }))} />}
            {(dialog === 'editItems' || dialog === 'reviewItems') && (
                <EditItemsDialog open onClose={dialog === 'reviewItems' ? () => setDialog('review') : close} catalog={catalog} initial={basket} onSubmit={(payload) => send(flowCalls.editItems(ticketId, payload))} />
            )}
            {dialog === 'docNumber' && <DocNumberDialog open onClose={close} current={view.eform?.documentNumber ?? view.hardware?.requestNumber ?? ''} signedUploaded={Boolean(view.eform?.signedUploads?.length)} onSubmit={(value) => sendNumber(value)} />}
            {dialog === 'credentials' && credentials && <CredentialDialog open onClose={close} credentials={credentials} serverLabel={isVpn(view.eform?.formType ?? '') ? 'IP Server' : undefined} />}
            {dialog === 'rejectIT' && <RejectDialog open onClose={close} title="Tolak permintaan" onSubmit={(reason) => send(flowCalls.rejectByIt(ticketId, reason))} />}
            {dialog === 'cancelReq' && <RejectDialog open onClose={close} title="Batalkan permintaan" confirmLabel="Batalkan permintaan" onSubmit={() => send(flowCalls.cancel(ticketId))} noReason />}
            {dialog === 'schedule' && (
                <ScheduleProposeModal open onOpenChange={(open) => { if (!open) { close(); refresh(); } }} requestId={hardwareId} arrivedItems={arrivedItems} />
            )}
            {dialog === 'pickSlot' && scheduleRow && (
                <SlotPickerModal open onOpenChange={(open) => { if (!open) { close(); refresh(); } }} requestId={hardwareId} schedule={scheduleRow} />
            )}
        </>
    );
}

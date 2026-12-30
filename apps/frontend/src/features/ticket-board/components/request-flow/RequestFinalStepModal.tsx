import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/stores/useAuth';
import { TicketActionDialog } from '../ticket-detail/TicketActionDialog';
import { FulfillDialog } from './dialogs/FulfillDialog';
import { GrantAccessContainer } from './dialogs/GrantAccessContainer';
import { InstallDoneDialog } from './dialogs/InstallDoneDialog';
import { canResolveFromFlow, grantsWithForm, hasOfferedSlots, isWithoutRequesterFlow, requestNextStepMessage } from './requestFinalStep';
import { flowCalls, useRequestFlow, useRequestFlowAction } from './useRequestFlow';

interface RequestFinalStepModalProps {
    ticketId: string;
    onClose: () => void;
    /** For the approval stages: the ticket number the form's QR is compared with, and who asked (marks their files). */
    ticketNumber?: string;
    requesterId?: string;
}

/** Opens the request-flow final step (`GrantAccessDialog`, `InstallDoneDialog` or `FulfillDialog`) from list or kanban. */
export function RequestFinalStepModal({ ticketId, onClose, ticketNumber = '', requesterId }: RequestFinalStepModalProps) {
    const { user } = useAuth();
    const { data: view, isLoading, isError } = useRequestFlow(ticketId, true);
    const action = useRequestFlowAction(ticketId);
    const notified = useRef(false);
    // Storing a form or saving moves the request to its next phase and the flow is read again: the screen that was opened
    // stays until ICT is done with it, instead of turning into another dialog halfway (or closing itself with a notice).
    const [granting, setGranting] = useState(false);
    useEffect(() => { if (grantsWithForm(view)) setGranting(true); }, [view]);

    useEffect(() => {
        if (notified.current) return;
        if (isError) {
            notified.current = true;
            toast.error('Gagal memuat alur permintaan');
            onClose();
            return;
        }
        if (view && !granting && !canResolveFromFlow(view.phase, view.kind)) {
            notified.current = true;
            toast.info(requestNextStepMessage(view.phase, { slotsOffered: hasOfferedSlots(view) }));
            onClose();
        }
    }, [isError, view, onClose, granting]);

    if (isLoading) {
        return (
            <TicketActionDialog open onClose={onClose} title="Memuat tahap akhir">
                <div className="ticket-action-inner req-dialog">
                    <p className="req-dialog__intro">Memuat tahap akhir permintaan…</p>
                </div>
            </TicketActionDialog>
        );
    }

    if (view && (granting || grantsWithForm(view))) {
        return <GrantAccessContainer view={view} ticketId={ticketId} ticketNumber={ticketNumber} requesterId={requesterId} onClose={onClose} onDone={onClose} />;
    }
    if (!view || !canResolveFromFlow(view.phase, view.kind)) return null;

    const withoutRequester = isWithoutRequesterFlow(view);

    if (view.kind === 'HARDWARE' && (view.phase === 'install' || view.phase === 'schedule')) {
        const items = view.hardware?.items ?? [];
        const installedIds = new Set((view.hardware?.assets ?? []).map((asset) => asset.itemId));
        const flowItems = items
            .filter((i) => i.deliveryStatus === 'ARRIVED' && !installedIds.has(i.id))
            .map((i) => ({ id: i.id, name: i.name, recipient: i.recipient, quantity: 1 }));
        return (
            <InstallDoneDialog
                open
                complete={!withoutRequester}
                withoutRequester={withoutRequester}
                onClose={onClose}
                signerName={user?.fullName ?? ''}
                items={flowItems}
                onSubmit={(payload) => action.mutateAsync(flowCalls.installDone(ticketId, {
                    ...payload,
                    ...(withoutRequester ? { withoutRequester: true } : { complete: true }),
                }))}
            />
        );
    }

    return (
        <FulfillDialog
            open
            complete
            onClose={onClose}
            signerName={user?.fullName ?? ''}
            formType={view.eform?.formType ?? ''}
            startDate={view.eform?.startDate}
            endDate={view.eform?.endDate}
            approvalMode={view.eform?.approvalMode}
            issue={view.accessIssue}
            onSubmit={(payload) => action.mutateAsync(flowCalls.fulfill(ticketId, { ...payload, complete: true }))}
        />
    );
}

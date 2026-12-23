import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import type { KanbanTicket } from '../components/KanbanBoardParts';
import {
    canResolveFromFlow,
    handleFinalStepConflict,
    isRequestFlowResolveBlocked,
    requestNextStepMessage,
} from '../components/request-flow/requestFinalStep';
import { isNonSlaTicket } from '../utils/nonSlaTicket';
import { isHandledByTakeoverDialog, useStatusTakeover, type TakeoverOptions } from './useStatusTakeover';

/** Landing highlight duration after a card changes column (matches --dur-3 with headroom). */
const LANDED_MS = 600;

interface UseKanbanStatusActionsParams {
    kanbanKey: readonly unknown[];
    tickets: KanbanTicket[];
    selectedTicket: KanbanTicket | null;
    setSelectedTicket: React.Dispatch<React.SetStateAction<KanbanTicket | null>>;
}

/** Handles Kanban status updates, takeover prompts, waiting-vendor dialog, and request-flow final-step intercepts. */
export function useKanbanStatusActions({
    kanbanKey,
    tickets,
    selectedTicket,
    setSelectedTicket,
}: UseKanbanStatusActionsParams) {
    const queryClient = useQueryClient();
    const statusTakeover = useStatusTakeover();
    const [landedId, setLandedId] = useState<string | null>(null);
    const [vendorTicket, setVendorTicket] = useState<KanbanTicket | null>(null);
    const [finalStepTicketId, setFinalStepTicketId] = useState<string | null>(null);
    const landedTimer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(landedTimer.current), []);

    const updateStatusMutation = useMutation({
        mutationFn: async ({ id, status, takeover }: { id: string; status: string; takeover?: TakeoverOptions }) => {
            // skipToast: the takeover 409 opens a dialog instead; other errors are toasted in onError.
            await api.patch(`/tickets/${id}/status`, { status, ...takeover }, { skipToast: true });
        },
        onMutate: async ({ id, status }) => {
            await queryClient.cancelQueries({ queryKey: kanbanKey });
            const previousTickets = queryClient.getQueryData<KanbanTicket[]>(kanbanKey);
            const previousSelected = selectedTicket;

            queryClient.setQueryData<KanbanTicket[]>(kanbanKey, (old) =>
                old?.map((t) => (t.id === id ? { ...t, status: status as KanbanTicket['status'] } : t)) ?? [],
            );

            if (selectedTicket?.id === id) {
                setSelectedTicket((prev) => (prev ? { ...prev, status: status as KanbanTicket['status'] } : null));
            }

            return { previousTickets, previousSelected };
        },
        onError: (err, variables, context) => {
            queryClient.setQueryData(kanbanKey, context?.previousTickets);
            if (context?.previousSelected && selectedTicket?.id === variables.id) {
                setSelectedTicket(context.previousSelected);
            }
            if (handleFinalStepConflict(err, () => setFinalStepTicketId(variables.id))) return;
            if (!isHandledByTakeoverDialog(err, variables.takeover)) {
                toast.error(getApiErrorMessage(err, 'Gagal memperbarui status'));
            }
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'kanban'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'oracle-k2'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'web-dev'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'mobile-dev'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        },
        onSuccess: (_, { id }) => {
            toast.success('Status tiket diperbarui');
            setLandedId(id);
            window.clearTimeout(landedTimer.current);
            landedTimer.current = window.setTimeout(() => setLandedId(null), LANDED_MS);
        },
    });

    // A takeover confirmation opens before the optimistic move, so cancelling leaves the card in place.
    const sendStatus = (ticket: KanbanTicket, status: string, vendor?: Pick<TakeoverOptions, 'vendorVisitAt' | 'vendorNote'>) => {
        statusTakeover
            .request(ticket, status, (takeover) => updateStatusMutation.mutateAsync({ id: ticket.id, status, takeover: { ...takeover, ...vendor } }))
            .catch((err) => {
                if (!(err as { isAxiosError?: boolean })?.isAxiosError && err instanceof Error) {
                    toast.error(err.message);
                }
            });
    };

    const changeStatus = (id: string, status: string) => {
        const ticket = tickets.find((t) => t.id === id) ?? (selectedTicket?.id === id ? selectedTicket : undefined);
        if (!ticket) return;
        if (status === 'RESOLVED' && isNonSlaTicket(ticket) && isRequestFlowResolveBlocked(ticket.flowPhase)) {
            if (canResolveFromFlow(ticket.flowPhase, ticket.requestKind)) {
                setFinalStepTicketId(ticket.id);
            } else {
                toast.info(requestNextStepMessage(ticket.flowPhase, { slotsOffered: ticket.flowScheduleAwaitingUser }));
            }
            return;
        }
        // Waiting Vendor asks why and when, like the Tabel view; nothing moves until it is confirmed.
        if (status === 'WAITING_VENDOR') {
            setVendorTicket(ticket);
            return;
        }
        sendStatus(ticket, status);
    };

    return {
        statusTakeover,
        landedId,
        vendorTicket,
        setVendorTicket,
        finalStepTicketId,
        setFinalStepTicketId,
        sendStatus,
        changeStatus,
    };
}

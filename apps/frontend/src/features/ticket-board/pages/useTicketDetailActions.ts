import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { saveResponse } from '@/lib/pdf/downloadFile';
import { eformFileName } from '@/lib/pdf/eformFileName';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { handleFinalStepConflict } from '../components/request-flow/requestFinalStep';
import { isTerminalStatus } from '../components/ticket-detail/constants';
import { StatusChangeCancelledError } from '../components/ticket-detail/statusChangeCancelled';
import type { StatusChangeExtra } from '../components/ticket-detail/TicketSidebar';
import type { TicketDetail } from '../components/ticket-detail/types';
import type { ForwardTargetTeam } from '../components/TicketForwardDialog';
import { isHandledByTakeoverDialog, useStatusTakeover, type TakeoverOptions } from '../hooks/useStatusTakeover';

/** Saves the document PDF of a request ticket under its tidy name (the server's, else built from `naming`). */
export async function downloadRequestPdf(
    ticketId: string, version: number, naming?: { ticketNumber: string; formType?: string | null; number?: string | null; requesterName?: string | null },
): Promise<void> {
    try {
        const response = await api.get(`/request-flow/${ticketId}/document.pdf`, { params: { v: version }, responseType: 'blob' });
        const fallback = naming?.formType
            ? eformFileName({ formType: naming.formType, number: naming.number || naming.ticketNumber, requesterName: naming.requesterName, version })
            : `${naming?.ticketNumber ?? ticketId}_v${version}.pdf`;
        saveResponse(response, fallback);
    } catch {
        toast.error('Gagal mengunduh dokumen');
    }
}

export function useTicketDetailActions(
    id: string | undefined,
    ticket: TicketDetail | undefined,
    onOpenRequestResolve: (ticketId: string) => void,
) {
    const queryClient = useQueryClient();
    const [isResolving, setIsResolving] = useState(false);
    const statusTakeover = useStatusTakeover();
    const { request: requestStatusTakeover } = statusTakeover;

    const handleResolveTicket = useCallback(async (resolutionNote?: string, files?: File[]) => {
        if (!ticket || isTerminalStatus(ticket.status)) return;

        setIsResolving(true);
        try {
            await api.patch(
                `/tickets/${id}/status`,
                {
                    status: 'RESOLVED',
                    ...(resolutionNote?.trim() ? { resolutionNote: resolutionNote.trim() } : {}),
                },
                { skipToast: true },
            );

            const noteText = resolutionNote?.trim() || 'Masalah pada tiket ini telah berhasil diselesaikan.';
            const statementContent = `✅ Tiket Dinyatakan Selesai (Resolved)\n\n📌 Tindakan & Solusi:\n${noteText}`;

            const formData = new FormData();
            formData.append('content', statementContent);
            formData.append('mentionedUserIds', JSON.stringify([]));
            formData.append('isInternal', 'false');
            if (files && files.length > 0) {
                Array.from(files).forEach((file) => {
                    formData.append('files', file);
                });
            }

            try {
                await api.post(`/tickets/${id}/reply`, formData, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                    skipToast: true,
                });
                toast.success('Tiket berhasil diselesaikan');
            } catch (replyErr: unknown) {
                toast.error(getApiErrorMessage(replyErr, 'Tiket berstatus Resolved, namun pesan penyelesaian gagal dikirim'));
            }
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        } catch (err: unknown) {
            if (!handleFinalStepConflict(err, () => onOpenRequestResolve(ticket.id))) {
                toast.error(getApiErrorMessage(err, 'Gagal menyelesaikan tiket'));
            }
            throw err;
        } finally {
            setIsResolving(false);
        }
    }, [ticket, id, queryClient, onOpenRequestResolve]);

    const handleStatusChange = useCallback(async (status: string, extra?: StatusChangeExtra) => {
        if (!ticket) return;
        const send = async (takeover: TakeoverOptions) => {
            try {
                await api.patch(`/tickets/${id}/status`, { status, ...takeover, ...extra }, { skipToast: true });
            } catch (err) {
                if (
                    !isHandledByTakeoverDialog(err, takeover) &&
                    !handleFinalStepConflict(err, () => onOpenRequestResolve(ticket.id))
                ) {
                    toast.error(getApiErrorMessage(err, 'Gagal memperbarui status'));
                }
                throw err;
            }
        };
        const applied = await requestStatusTakeover(ticket, status, send);
        if (!applied) throw new StatusChangeCancelledError();
        queryClient.invalidateQueries({ queryKey: ['ticket', id] });
        queryClient.invalidateQueries({ queryKey: ['tickets'] });
        queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    }, [ticket, id, queryClient, requestStatusTakeover, onOpenRequestResolve]);

    const handleFieldChange = useCallback(async (
        field: 'assignee' | 'status' | 'priority' | 'category' | 'device',
        value: string,
        reasonOrNote?: string,
        files?: File[],
        extra?: StatusChangeExtra,
    ) => {
        if (field === 'status' && value === 'RESOLVED') {
            await handleResolveTicket(reasonOrNote, files);
            return;
        }
        if (field === 'status') {
            await handleStatusChange(value, extra);
            return;
        }

        const endpointMap = {
            assignee: `/tickets/${id}/assign`,
            priority: `/tickets/${id}/priority`,
            category: `/tickets/${id}/category`,
            device: `/tickets/${id}/device`,
        };
        const bodyMap = {
            assignee: { assigneeId: value || undefined, reason: reasonOrNote },
            priority: { priority: value },
            category: { category: value },
            device: { device: value },
        };
        try {
            await api.patch(endpointMap[field], bodyMap[field]);
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            if (field === 'assignee') {
                queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
            }
        } catch {
            toast.error(`Gagal memperbarui ${field}`);
            throw new Error(`Failed to update ${field}`);
        }
    }, [id, queryClient, handleResolveTicket, handleStatusChange]);

    const handleRescheduleVendorVisit = useCallback(async (vendorVisitAt: string, vendorNote: string) => {
        try {
            await api.patch(`/tickets/${id}/vendor-visit`, { vendorVisitAt, vendorNote }, { skipToast: true });
            toast.success('Jadwal vendor diperbarui');
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
        } catch (err) {
            toast.error(getApiErrorMessage(err, 'Gagal mengubah jadwal vendor'));
            throw err;
        }
    }, [id, queryClient]);

    const handleForwardTicket = useCallback(async (targetTeam: ForwardTargetTeam, reason: string, targetSiteId?: string) => {
        try {
            await api.post(`/tickets/${id}/forward`, targetSiteId ? { targetTeam, reason, targetSiteId } : { targetTeam, reason });
            toast.success(targetSiteId ? 'Tiket berhasil diteruskan ke site tujuan' : 'Ticket berhasil diteruskan ke tim lain');
            queryClient.invalidateQueries({ queryKey: ['ticket', id] });
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'Gagal meneruskan tiket'));
            throw err;
        }
    }, [id, queryClient]);

    return {
        isResolving,
        statusTakeover,
        handleResolveTicket,
        handleFieldChange,
        handleRescheduleVendorVisit,
        handleForwardTicket,
    };
}

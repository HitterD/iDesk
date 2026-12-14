import React from 'react';
import { PDFPreviewModal, type usePDFPreview } from '@/features/reports/components/PDFPreviewModal';
import { TicketForwardDialog, type ForwardTargetTeam } from '../TicketForwardDialog';
import { KbSuggestionDialog } from '../KbSuggestionDialog';
import { ReassignConfirmDialog, type ReassignConfirmDialogProps } from '../ReassignConfirmDialog';
import { TicketMediaViewerDialog } from './media/TicketMediaViewerDialog';
import type { TicketMediaViewerState } from './media/useTicketMediaViewer';
import type { TicketChatHandle } from './TicketChat';
import { ExtendSlaModal, type ExtendSlaModalProps } from './ExtendSlaModal';
import { SetTicketReminderModal } from './SetTicketReminderModal';
import type { TicketDetail } from './types';

interface TicketDetailDialogsProps {
    ticketId: string;
    ticket: TicketDetail;
    mediaViewer: TicketMediaViewerState;
    chatRef: React.RefObject<TicketChatHandle | null>;
    isChatLocked: boolean;
    pdfPreview: ReturnType<typeof usePDFPreview>;
    reminderOpen: boolean;
    onCloseReminder: () => void;
    onReminderCreated: () => void;
    forwardOpen: boolean;
    onCloseForward: () => void;
    onForward: (targetTeam: ForwardTargetTeam, reason: string, targetSiteId?: string) => Promise<void>;
    canExtendSla: boolean;
    extendSlaOpen: boolean;
    onCloseExtendSla: () => void;
    onExtendSla: ExtendSlaModalProps['onConfirm'];
    isExtendingSla: boolean;
    statusTakeoverDialogProps: ReassignConfirmDialogProps | null;
    suggestionsOpen: boolean;
    onCloseSuggestions: () => void;
}

export const TicketDetailDialogs: React.FC<TicketDetailDialogsProps> = ({
    ticketId,
    ticket,
    mediaViewer,
    chatRef,
    isChatLocked,
    pdfPreview,
    reminderOpen,
    onCloseReminder,
    onReminderCreated,
    forwardOpen,
    onCloseForward,
    onForward,
    canExtendSla,
    extendSlaOpen,
    onCloseExtendSla,
    onExtendSla,
    isExtendingSla,
    statusTakeoverDialogProps,
    suggestionsOpen,
    onCloseSuggestions,
}) => (
    <>
        <TicketMediaViewerDialog viewer={mediaViewer} chatRef={chatRef} canReply={!isChatLocked} />

        <PDFPreviewModal
            isOpen={pdfPreview.isOpen}
            onClose={pdfPreview.closePreview}
            pdfUrl={pdfPreview.previewConfig?.url || ''}
            filename={pdfPreview.previewConfig?.filename || ''}
            title={pdfPreview.previewConfig?.title || ''}
        />

        <SetTicketReminderModal
            isOpen={reminderOpen}
            onClose={onCloseReminder}
            ticketId={ticket.id}
            ticketNumber={ticket.ticketNumber}
            ticketTitle={ticket.title}
            assignedAgent={ticket.assignedTo ? {
                id: ticket.assignedTo.id,
                fullName: ticket.assignedTo.fullName,
                email: ticket.assignedTo.email,
            } : null}
            onReminderCreated={onReminderCreated}
        />

        <TicketForwardDialog
            isOpen={forwardOpen}
            onClose={onCloseForward}
            ticket={{
                id: ticket.id,
                ticketNumber: ticket.ticketNumber,
                title: ticket.title,
                handlingTeam: ticket.handlingTeam,
                siteId: ticket.siteId ?? ticket.site?.id ?? null,
                site: ticket.site ?? null,
            }}
            onConfirm={async (targetTeam, reason, targetSiteId) => {
                await onForward(targetTeam, reason, targetSiteId);
                onCloseForward();
            }}
        />

        {canExtendSla && (
            <ExtendSlaModal
                isOpen={extendSlaOpen}
                onClose={onCloseExtendSla}
                ticket={{
                    id: ticket.id,
                    ticketNumber: ticket.ticketNumber,
                    title: ticket.title,
                    slaTarget: ticket.slaTarget,
                    status: ticket.status,
                    slaRemainingMinutes: ticket.slaRemainingMinutes,
                    priority: ticket.priority,
                }}
                onConfirm={onExtendSla}
                isLoading={isExtendingSla}
            />
        )}

        {statusTakeoverDialogProps && <ReassignConfirmDialog {...statusTakeoverDialogProps} />}

        <KbSuggestionDialog
            isOpen={suggestionsOpen}
            onClose={onCloseSuggestions}
            ticketId={ticketId}
            basePath="/kb"
        />
    </>
);

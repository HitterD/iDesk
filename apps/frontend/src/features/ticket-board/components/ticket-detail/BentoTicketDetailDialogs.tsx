import React from 'react';
import { ImageLightbox } from './ImageLightbox';
import { SetTicketReminderModal } from './SetTicketReminderModal';
import { ExtendSlaModal } from './ExtendSlaModal';
import { TicketForwardDialog, type ForwardTargetTeam } from '../TicketForwardDialog';
import { ReassignConfirmDialog, type ReassignConfirmDialogProps } from '../ReassignConfirmDialog';
import { KbSuggestionDialog } from '../KbSuggestionDialog';
import { PDFPreviewModal } from '@/features/reports/components/PDFPreviewModal';
import type { SlaAdjustmentReasonCategory, TicketDetail } from './types';

interface BentoTicketDetailDialogsProps {
    ticket: TicketDetail;
    lightboxImage: string | null;
    onCloseLightbox: () => void;
    pdfPreview: {
        isOpen: boolean;
        closePreview: () => void;
        previewConfig: { url: string; filename: string; title: string } | null;
    };
    reminderOpen: boolean;
    onCloseReminder: () => void;
    onReminderCreated: () => void;
    forwardOpen: boolean;
    onCloseForward: () => void;
    onConfirmForward: (targetTeam: ForwardTargetTeam, reason: string, targetSiteId?: string) => Promise<void>;
    canExtendSla: boolean;
    extendSlaOpen: boolean;
    onCloseExtendSla: () => void;
    onConfirmExtendSla: (data: {
        reasonCategory: SlaAdjustmentReasonCategory;
        reasonText: string;
        newTargetDate?: string;
        minutes?: number;
    }) => Promise<void>;
    isExtendingSla: boolean;
    takeoverDialogProps: ReassignConfirmDialogProps | null;
    suggestionsOpen: boolean;
    onCloseSuggestions: () => void;
}

export const BentoTicketDetailDialogs: React.FC<BentoTicketDetailDialogsProps> = ({
    ticket,
    lightboxImage,
    onCloseLightbox,
    pdfPreview,
    reminderOpen,
    onCloseReminder,
    onReminderCreated,
    forwardOpen,
    onCloseForward,
    onConfirmForward,
    canExtendSla,
    extendSlaOpen,
    onCloseExtendSla,
    onConfirmExtendSla,
    isExtendingSla,
    takeoverDialogProps,
    suggestionsOpen,
    onCloseSuggestions,
}) => (
    <>
        {lightboxImage && <ImageLightbox src={lightboxImage} onClose={onCloseLightbox} />}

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
            onConfirm={onConfirmForward}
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
                onConfirm={onConfirmExtendSla}
                isLoading={isExtendingSla}
            />
        )}

        {takeoverDialogProps && <ReassignConfirmDialog {...takeoverDialogProps} />}

        <KbSuggestionDialog
            isOpen={suggestionsOpen}
            onClose={onCloseSuggestions}
            ticketId={ticket.id}
            basePath="/kb"
        />
    </>
);

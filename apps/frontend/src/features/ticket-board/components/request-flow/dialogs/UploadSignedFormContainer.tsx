import { useMemo } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useTicketMessages } from '@/features/ticket-board/hooks/useTickets';
import type { RequestFlowView } from '../flowTypes';
import { collectChatFormCandidates, type ChatFormSourceMessage } from '../signedFormSources';
import { UploadSignedFormDialog } from './UploadSignedFormDialog';

interface Props {
    view: RequestFlowView;
    ticketId: string;
    requesterId?: string;
    /** ICT uploading on the requester's behalf may also pick a file already sent in the chat. */
    isIct: boolean;
    onClose: () => void;
    refresh: () => void;
}

const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

export function UploadSignedFormContainer({ view, ticketId, requesterId, isIct, onClose, refresh }: Props) {
    const messages = useTicketMessages(isIct ? ticketId : '');
    const chatFiles = useMemo(
        () => (isIct ? collectChatFormCandidates(messages.data as ChatFormSourceMessage[] | undefined, requesterId) : []),
        [isIct, messages.data, requesterId],
    );
    const done = () => { toast.success('Form ber-TTD berhasil diunggah'); refresh(); };
    return (
        <UploadSignedFormDialog
            open onClose={onClose} formType={view.eform?.formType} isReupload={Boolean(view.eform?.signedUploads?.length)}
            chatFiles={chatFiles}
            onSubmitChat={isIct ? async (file) => {
                const fd = new FormData();
                fd.append('messageId', file.messageId);
                fd.append('attachmentPath', file.path);
                await api.post(`/request-flow/${ticketId}/signed-form`, fd, MULTIPART);
                done();
            } : undefined}
            onSubmit={async (files) => {
                const fd = new FormData();
                files.forEach((f) => fd.append('files', f));
                await api.post(`/request-flow/${ticketId}/signed-form`, fd, MULTIPART);
                done();
            }}
        />
    );
}

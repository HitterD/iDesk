import { useMemo } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { useTicketMessages } from '@/features/ticket-board/hooks/useTickets';
import type { RequestFlowView } from '../flowTypes';
import { readQrInBrowser } from '../qrReader';
import { useRequestFlowAction } from '../useRequestFlow';
import { collectChatFormCandidates, type ChatFormCandidate, type ChatFormSourceMessage } from '../signedFormSources';
import { pendingSteps, SignedFormResolveDialog, type SignedFormResolvePayload } from './SignedFormResolveDialog';

interface Props {
    view: RequestFlowView;
    ticketId: string;
    /** Compared with the form's QR; may be empty when opened from a list. */
    ticketNumber: string;
    requesterId?: string;
    onClose: () => void;
    refresh: () => void;
}

/** Fetches a chat attachment (signed-in, like the chat's own previews) so the dialog can show it and read its QR. */
async function loadCandidate(candidate: ChatFormCandidate): Promise<File> {
    const res = await fetch(candidate.url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const type = candidate.kind === 'pdf' ? 'application/pdf' : blob.type || 'image/jpeg';
    return new File([blob], candidate.name, { type });
}

/** The paper-sign call: every open signature at once, from the chat file or the upload; the QR is only recorded. */
export function paperSignForm(payload: SignedFormResolvePayload): FormData {
    const form = new FormData();
    if (payload.source.from === 'upload') form.append('file', payload.source.file);
    else {
        form.append('messageId', payload.source.candidate.messageId);
        form.append('attachmentPath', payload.source.candidate.path);
    }
    form.append('allSteps', 'true');
    if (payload.qr) form.append('qr', payload.qr);
    if (payload.reason) form.append('reason', payload.reason);
    return form;
}

/** The version the document ended on. Only for the success message: the save already succeeded, so a failed read is not an error. */
async function savedVersion(ticketId: string): Promise<number | undefined> {
    try {
        return (await api.get(`/request-flow/${ticketId}`)).data?.documentVersion;
    } catch {
        return undefined;
    }
}

/** Wires the signed-form dialog of a hardware request to the ticket's chat and the request-flow API. */
export function SignedFormResolveContainer({ view, ticketId, ticketNumber, requesterId, onClose, refresh }: Props) {
    const { user } = useAuth();
    const messages = useTicketMessages(ticketId);
    const action = useRequestFlowAction(ticketId);
    const candidates = useMemo(
        () => collectChatFormCandidates(messages.data as ChatFormSourceMessage[] | undefined, requesterId),
        [messages.data, requesterId],
    );
    return (
        <SignedFormResolveDialog
            open onClose={onClose}
            ticketNumber={ticketNumber} version={view.documentVersion}
            approvals={pendingSteps(view.approvals)}
            candidates={candidates}
            viewerName={user?.fullName ?? ''}
            loadCandidate={loadCandidate} readQr={readQrInBrowser}
            onSubmit={async (payload) => {
                await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/paper-sign`, body: paperSignForm(payload) });
                toast.success('Form ber-TTD tersimpan');
                refresh();
                return savedVersion(ticketId);
            }}
        />
    );
}

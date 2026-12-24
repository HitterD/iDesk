import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { useTicketMessages } from '@/features/ticket-board/hooks/useTickets';
import type { RequestFlowView } from '../flowTypes';
import { readQrInBrowser } from '../qrReader';
import { flowCalls, useRequestFlowAction } from '../useRequestFlow';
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

/** The access step's body: what the dialog collected, with the chat's access document named in the note. */
export function fulfillBody(payload: SignedFormResolvePayload, accessName?: string): Record<string, unknown> {
    const note = [payload.fulfill.note as string | undefined, accessName ? `Dokumen akses: ${accessName} (dikirim di chat)` : undefined].filter(Boolean).join('\n');
    return { ...payload.fulfill, ...(note ? { note } : {}), complete: true };
}

/** The version the document ended on. Only for the success message: the save already succeeded, so a failed read is not an error. */
async function savedVersion(ticketId: string): Promise<number | undefined> {
    try {
        return (await api.get(`/request-flow/${ticketId}`)).data?.documentVersion;
    } catch {
        return undefined;
    }
}

/** Wires the "Selesaikan dengan form ber-TTD" dialog to the ticket's chat and the request-flow API. */
export function SignedFormResolveContainer({ view, ticketId, ticketNumber, requesterId, onClose, refresh }: Props) {
    const { user } = useAuth();
    const messages = useTicketMessages(ticketId);
    const action = useRequestFlowAction(ticketId);
    /** Set once the signed form is in: it cannot be swapped any more, and a retry must not import it again. */
    const [formSaved, setFormSaved] = useState(false);
    const candidates = useMemo(
        () => collectChatFormCandidates(messages.data as ChatFormSourceMessage[] | undefined, requesterId),
        [messages.data, requesterId],
    );
    return (
        <SignedFormResolveDialog
            open onClose={onClose}
            ticketNumber={ticketNumber} version={view.documentVersion}
            formType={view.eform?.formType ?? ''} endDate={view.eform?.endDate}
            approvals={pendingSteps(view.approvals)}
            candidates={candidates}
            viewerName={user?.fullName ?? ''}
            withAccessStep={view.kind === 'EFORM'}
            formSaved={formSaved}
            loadCandidate={loadCandidate} readQr={readQrInBrowser}
            onSubmit={async (payload) => {
                // 1) the signed form becomes the next document version and closes the open signatures.
                if (!formSaved) {
                    await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/paper-sign`, body: paperSignForm(payload) });
                    setFormSaved(true);
                }
                if (view.kind !== 'EFORM') {
                    toast.success('Form ber-TTD tersimpan');
                    refresh();
                    return savedVersion(ticketId);
                }
                // 2) access given and the ticket resolved. If this fails, the form is already in and Resolved opens the access step.
                const access = candidates.find((c) => c.path === payload.accessAttachmentPath);
                await action.mutateAsync(flowCalls.fulfill(ticketId, fulfillBody(payload, access?.name)));
                toast.success('Tiket diselesaikan dengan form ber-TTD');
                refresh();
                return savedVersion(ticketId);
            }}
        />
    );
}

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { useTicketMessages } from '@/features/ticket-board/hooks/useTickets';
import type { RequestFlowView, SignedUploadVersion } from '../flowTypes';
import { formSources, uploadSource, type FormSource, type StoredSource } from '../formSources';
import type { ChatFormSourceMessage } from '../signedFormSources';
import { flowCalls, useRequestFlowAction } from '../useRequestFlow';
import { asksCredentials } from './accessData';
import { GrantAccessDialog } from './GrantAccessDialog';

interface Props {
    view: RequestFlowView;
    ticketId: string;
    /** Compared with the form's QR; may be empty when opened from a list. */
    ticketNumber: string;
    requesterId?: string;
    onClose: () => void;
    /** After the access was given; the caller closes the screen. */
    onDone: () => void;
}

/** Wires "Berikan akses" to the ticket's chat, its stored forms and the request-flow API. */
export function GrantAccessContainer({ view, ticketId, ticketNumber, requesterId, onClose, onDone }: Props) {
    const { user } = useAuth();
    const messages = useTicketMessages(ticketId);
    const queryClient = useQueryClient();
    const action = useRequestFlowAction(ticketId);
    const sources = useMemo(() => formSources(view, messages.data as ChatFormSourceMessage[] | undefined, requesterId), [view, messages.data, requesterId]);
    const [previous, setPrevious] = useState<{ server: string; username: string } | null>(null);

    // Correcting an access that does not work starts from what was given. The password is typed again, never shown here.
    const fixes = Boolean(view.accessIssue && view.eform?.hasCredentials && asksCredentials(view.eform.formType));
    useEffect(() => {
        if (!fixes) return undefined;
        let open = true;
        api.get(`/request-flow/${ticketId}/credentials`, { skipToast: true })
            .then(({ data }) => { if (open) setPrevious({ server: data.server ?? '', username: data.username ?? '' }); })
            .catch(() => undefined); // The fields simply start empty.
        return () => { open = false; };
    }, [fixes, ticketId]);

    const store = async (from: FormSource | File[]): Promise<StoredSource> => {
        const body = new FormData();
        if (Array.isArray(from)) from.forEach((file) => body.append('files', file));
        else if (from.kind === 'chat') {
            body.append('messageId', from.candidate.messageId);
            body.append('attachmentPath', from.candidate.path);
        } else return from;
        const saved = (await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/signed-form`, body })) as SignedUploadVersion;
        return uploadSource(saved, user?.fullName ?? 'ICT');
    };

    return (
        <GrantAccessDialog
            view={view} ticketId={ticketId} ticketNumber={ticketNumber} signerName={user?.fullName ?? ''} sources={sources} previousAccess={previous}
            onStore={store} onClose={onClose}
            onDiscard={view.eform?.approvalMode === 'IN_APP' ? async (uploadId) => {
                await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/signed-form/${uploadId}/discard` });
                // The list has to be without it before the dialog picks the next form.
                await queryClient.refetchQueries({ queryKey: ['request-flow', ticketId], exact: true });
            } : undefined}
            onSubmit={async (body) => {
                await action.mutateAsync(flowCalls.fulfill(ticketId, body));
                toast.success('Akses diberikan, tiket Resolved');
                onDone();
            }}
        />
    );
}

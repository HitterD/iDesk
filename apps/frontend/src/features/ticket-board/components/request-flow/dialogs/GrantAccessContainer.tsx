import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { useTicketMessages } from '@/features/ticket-board/hooks/useTickets';
import type { RequestFlowView, SignedUploadVersion } from '../flowTypes';
import { formSources, uploadSource, type FormSource, type StoredSource } from '../formSources';
import type { ChatFormSourceMessage } from '../signedFormSources';
import { flowCalls, useRequestFlowAction } from '../useRequestFlow';
import { latestFinal } from '../SignedFormCard';
import { asksCredentials, type AccessData } from './accessData';
import { GrantAccessDialog } from './GrantAccessDialog';

interface Props {
    view: RequestFlowView;
    ticketId: string;
    /** Compared with the form's QR; may be empty when opened from a list. */
    ticketNumber: string;
    requesterId?: string;
    /** Corrects the final document instead of giving the access. */
    repair?: boolean;
    onClose: () => void;
    /** After it was saved; the caller closes the screen. */
    onDone: () => void;
}

/** The final version on screen when ICT opened "Perbaiki dokumen", and the form it was made from. */
function replacedVersion(view: RequestFlowView): { version: number; sourceKey?: string } {
    const from = latestFinal(view.revisions)?.signedForm;
    return { version: view.documentVersion, sourceKey: from && (from.uploadId ?? `scan-${from.version}`) };
}

/** Wires "Berikan akses" and "Perbaiki dokumen" to the ticket's chat, its stored forms and the request-flow API. */
export function GrantAccessContainer({ view, ticketId, ticketNumber, requesterId, repair = false, onClose, onDone }: Props) {
    const { user } = useAuth();
    const messages = useTicketMessages(ticketId);
    const queryClient = useQueryClient();
    const action = useRequestFlowAction(ticketId);
    const sources = useMemo(() => formSources(view, messages.data as ChatFormSourceMessage[] | undefined, requesterId), [view, messages.data, requesterId]);
    const [previous, setPrevious] = useState<Partial<AccessData> | null>(null);
    const [replaced] = useState(() => (repair ? replacedVersion(view) : undefined));
    /** Forms brought in from this screen: nothing on a finished ticket changes until the corrected document is saved. */
    const broughtIn = useRef<string[]>([]);

    // Correcting an access that does not work starts from what was given, and the password is typed again. Correcting the
    // document keeps the password unless ICT changes it: it comes from the same audited read as "Lihat kredensial".
    const fixes = Boolean((repair || view.accessIssue) && view.eform?.hasCredentials && asksCredentials(view.eform.formType));
    useEffect(() => {
        if (!fixes) return undefined;
        let open = true;
        api.get(`/request-flow/${ticketId}/credentials`, { skipToast: true })
            .then(({ data }) => {
                if (!open) return;
                const login = { server: data.server ?? '', username: data.username ?? '' };
                setPrevious(!repair ? login : data.passwordKept ? { ...login, passwordKept: true } : { ...login, password: data.password ?? '' });
            })
            .catch(() => undefined); // The fields simply start empty.
        return () => { open = false; };
    }, [fixes, repair, ticketId]);

    const store = async (from: FormSource | File[]): Promise<StoredSource> => {
        const body = new FormData();
        if (Array.isArray(from)) from.forEach((file) => body.append('files', file));
        else if (from.kind === 'chat') {
            body.append('messageId', from.candidate.messageId);
            body.append('attachmentPath', from.candidate.path);
        } else return from;
        const saved = (await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/signed-form${repair ? '?repair=true' : ''}`, body })) as SignedUploadVersion;
        broughtIn.current.push(saved.id);
        return uploadSource(saved, user?.fullName ?? 'ICT');
    };

    /** Takes back the forms picked here that the final document does not use; one that fails only stays as history. */
    const takeBack = async (used?: unknown) => {
        const unused = broughtIn.current.filter((id) => id !== used);
        broughtIn.current = [];
        if (!repair || unused.length === 0) return;
        await Promise.allSettled(unused.map((id) => api.post(`/request-flow/${ticketId}/signed-form/${id}/discard`, {}, { skipToast: true })));
        void queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
    };

    return (
        <GrantAccessDialog
            view={view} ticketId={ticketId} ticketNumber={ticketNumber} signerName={user?.fullName ?? ''} sources={sources} previousAccess={previous} repair={replaced}
            onStore={store} onClose={() => { void takeBack(); onClose(); }}
            onDiscard={!repair && view.eform?.approvalMode === 'IN_APP' ? async (uploadId) => {
                await action.mutateAsync({ method: 'post', url: `/request-flow/${ticketId}/signed-form/${uploadId}/discard` });
                // The list has to be without it before the dialog picks the next form.
                await queryClient.refetchQueries({ queryKey: ['request-flow', ticketId], exact: true });
            } : undefined}
            onSubmit={async (body) => {
                if (repair) {
                    const { version } = (await action.mutateAsync(flowCalls.repairDocument(ticketId, body))) as { version: number };
                    toast.success(`Dokumen v${version} tersimpan`);
                    void takeBack(body.uploadId);
                } else {
                    await action.mutateAsync(flowCalls.fulfill(ticketId, body));
                    toast.success('Akses diberikan, tiket Resolved');
                }
                onDone();
            }}
        />
    );
}

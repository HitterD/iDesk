import { createContext, useCallback, useContext, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { create } from 'zustand';
import api from '@/lib/api';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { SIGNED_FORM_MAX_BYTES, SIGNED_FORM_MAX_FILES } from '@/features/client/components/create-request/EformSignedUploadBox';
import type { RequestFlowView, SignedUploadVersion } from './flowTypes';
import { usableUploads } from './formSources';

export const SIGNED_FORM_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const ALLOWED_NAME = /\.(pdf|jpe?g|png)$/i;
const UPLOAD_FAILED = 'File belum terkirim. Coba lagi.';
const UPLOAD_BUSY = 'Upload lain masih berlangsung. Tunggu sampai selesai lalu coba lagi.';

/** A file already in the ticket's chat. */
export interface ChatFile { messageId: string; path: string; name: string }
/** What is being sent now; `percent` is null while the server copies a chat file. */
export interface Sending { name: string; percent: number | null; chatPath?: string }
interface TicketState { sending: Sending | null; error: string | null }

const IDLE: TicketState = { sending: null, error: null };
/** One upload state per ticket: the bar, the card, the Dokumen tab and the chat all show the same one. */
const useUploadState = create<{ byTicket: Record<string, TicketState>; put: (ticketId: string, state: TicketState) => void }>((set) => ({
    byTicket: {},
    put: (ticketId, state) => set((all) => ({ byTicket: { ...all.byTicket, [ticketId]: state } })),
}));

/** Why these files cannot be sent, or null; the server checks again. */
export function filesProblem(files: File[]): string | null {
    if (files.length > SIGNED_FORM_MAX_FILES) return `Maksimal ${SIGNED_FORM_MAX_FILES} file sekali upload.`;
    const wrongType = files.find((f) => !ALLOWED_NAME.test(f.name));
    if (wrongType) return `${wrongType.name} tidak bisa dipakai. Gunakan PDF, JPG atau PNG.`;
    const tooBig = files.find((f) => f.size > SIGNED_FORM_MAX_BYTES);
    return tooBig ? `${tooBig.name} lebih dari 10 MB.` : null;
}

/** The signed form in use: the one the final document was made from, else the newest that still counts. */
export function signedFormInUse(view: Pick<RequestFlowView, 'phase' | 'eform'> | undefined): SignedUploadVersion | null {
    const uploads = view?.eform?.signedUploads;
    const validated = view?.phase === 'done' ? uploads?.find((u) => u.status === 'VALIDATED') : undefined;
    return validated ?? usableUploads(uploads)[0] ?? null;
}

/** Brings in the signed form, from the computer or from the chat; both end up in the same list on the ticket. */
export function useSignedFormUpload(ticketId: string) {
    const queryClient = useQueryClient();
    const { sending, error } = useUploadState((s) => s.byTicket[ticketId] ?? IDLE);

    const send = useCallback(async (first: Sending, body: FormData) => {
        const { byTicket, put } = useUploadState.getState();
        if (byTicket[ticketId]?.sending) {
            toast.error(UPLOAD_BUSY);
            throw new Error(UPLOAD_BUSY);
        }
        put(ticketId, { sending: first, error: null });
        try {
            await api.post(`/request-flow/${ticketId}/signed-form`, body, {
                skipToast: true,
                onUploadProgress: first.percent === null ? undefined : ({ progress }) =>
                    put(ticketId, { sending: { ...first, percent: Math.round((progress ?? 0) * 100) }, error: null }),
            });
            await queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
            for (const queryKey of [['ticket', ticketId], ['tickets'], ['my-tickets'], ['my-tickets-stats']]) void queryClient.invalidateQueries({ queryKey });
            put(ticketId, IDLE);
            toast.success('Form ber-TTD diterima');
        } catch (err) {
            const message = getApiErrorMessage(err, UPLOAD_FAILED);
            put(ticketId, { sending: null, error: message });
            toast.error(message);
            throw err;
        }
    }, [queryClient, ticketId]);

    const uploadFiles = useCallback(async (files: File[]): Promise<void> => {
        if (files.length === 0) return;
        const problem = filesProblem(files);
        if (problem) {
            useUploadState.getState().put(ticketId, { sending: null, error: problem });
            toast.error(problem);
            throw new Error(problem);
        }
        const body = new FormData();
        files.forEach((file) => body.append('files', file));
        await send({ name: files.map((f) => f.name).join(', '), percent: 0 }, body);
    }, [send, ticketId]);

    const takeFromChat = useCallback((file: ChatFile) => {
        const body = new FormData();
        body.append('messageId', file.messageId);
        body.append('attachmentPath', file.path);
        void send({ name: file.name, percent: null, chatPath: file.path }, body).catch(() => undefined);
    }, [send]);

    /** Older requests signed in the app: ICT takes a wrong file back; the forms before it count again. */
    const discard = useCallback(async (uploadId: string) => {
        const { put } = useUploadState.getState();
        try {
            await api.post(`/request-flow/${ticketId}/signed-form/${uploadId}/discard`, {}, { skipToast: true });
            put(ticketId, IDLE);
            await queryClient.invalidateQueries({ queryKey: ['request-flow', ticketId] });
            toast.success('Form dibuang');
        } catch (err) {
            put(ticketId, { sending: null, error: getApiErrorMessage(err, 'Form gagal dibuang. Coba lagi.') });
        }
    }, [queryClient, ticketId]);

    return useMemo(() => ({ sending, error, uploadFiles, takeFromChat, discard }), [sending, error, uploadFiles, takeFromChat, discard]);
}

/** Set around the chat of an E-Form ticket, so attachments and the request card know which form they belong to. */
export const SignedFormChatContext = createContext<{ ticketId: string; openDocument: () => void } | null>(null);
export const useSignedFormChat = () => useContext(SignedFormChatContext);

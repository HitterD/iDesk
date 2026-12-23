import type { AttachmentInfo } from '../ticket-detail/attachmentKind';
import { getAttachmentUrl } from '../ticket-detail/utils';

/** A file in the ticket's chat that could be the signed form: a PDF or a picture. */
export interface ChatFormCandidate {
    /** The stored path; the backend copies the file from here, so it is also the identity. */
    path: string;
    url: string;
    name: string;
    kind: 'pdf' | 'image';
    size: number | null;
    messageId: string;
    createdAt: string;
    senderId: string | null;
    senderName: string;
    /** Sent by the person who made the request: the most likely signed form. */
    fromRequester: boolean;
    /** Sent in an internal note (only ICT sees it). */
    internal: boolean;
}

export interface ChatFormSourceMessage {
    id: string;
    createdAt: string;
    isSystemMessage?: boolean;
    isInternal?: boolean;
    isDeleted?: boolean;
    attachments?: string[] | null;
    attachmentInfo?: AttachmentInfo[] | null;
    sender?: { id?: string; fullName: string } | null;
}

const PDF_EXT = /\.pdf$/i;
const IMAGE_EXT = /\.(png|jpe?g)$/i;
const strip = (path: string) => path.split(/[?#]/)[0];

/** pdf, image or nothing: the import takes PDF, PNG and JPG like "TTD kertas" does. */
export function formKindOf(path: string, info?: AttachmentInfo): ChatFormCandidate['kind'] | null {
    const mime = info?.mime ?? '';
    const name = info?.name ?? strip(path);
    if (mime === 'application/pdf' || PDF_EXT.test(name)) return 'pdf';
    if (mime === 'image/png' || mime === 'image/jpeg' || IMAGE_EXT.test(name)) return 'image';
    return null;
}

/**
 * Every PDF and picture sent in the ticket's chat, newest first. Deleted messages and system cards carry
 * none; internal notes are listed (only ICT opens this) and marked as such.
 */
export function collectChatFormCandidates(messages: ChatFormSourceMessage[] | null | undefined, requesterId?: string | null): ChatFormCandidate[] {
    const rows = (messages ?? []).filter((m) => !m.isDeleted && !m.isSystemMessage);
    const out = rows.flatMap((message) => {
        const infoByPath = new Map((message.attachmentInfo ?? []).map((info) => [info.path, info]));
        return (message.attachments ?? []).flatMap((path): ChatFormCandidate[] => {
            if (typeof path !== 'string' || path.startsWith('telegram:')) return [];
            const info = infoByPath.get(path);
            const kind = formKindOf(path, info);
            const url = getAttachmentUrl(path);
            if (!kind || !url) return [];
            const base = strip(path);
            return [{
                path,
                url,
                name: info?.name || decodeURIComponent(base.substring(base.lastIndexOf('/') + 1)) || 'Lampiran',
                kind,
                size: info?.size ?? null,
                messageId: message.id,
                createdAt: message.createdAt,
                senderId: message.sender?.id ?? null,
                senderName: message.sender?.fullName ?? 'Tidak diketahui',
                fromRequester: Boolean(requesterId && message.sender?.id === requesterId),
                internal: Boolean(message.isInternal),
            }];
        });
    });
    return out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** The file to preselect: the newest one the requester sent, else nothing (ICT picks). */
export function suggestedCandidate(list: ChatFormCandidate[]): ChatFormCandidate | null {
    return list.find((c) => c.fromRequester) ?? null;
}

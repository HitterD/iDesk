import { isVideoName } from '@/lib/file-validation';
import { getAttachmentUrl, isImageUrl } from '../utils';
import { PHOTO_ONLY_PATTERN, quotableText } from '../messageThread';
import type { AttachmentInfo } from '../attachmentKind';

export type MediaKind = 'image' | 'video';

export interface MediaSender {
    id?: string;
    fullName: string;
    avatarUrl?: string | null;
}

/** One picture or video the viewer can show, with the message it came from. */
export interface MediaItem {
    /** Resolved URL (what `getAttachmentUrl` returned); also the item's identity. */
    url: string;
    kind: MediaKind;
    name: string;
    /** Absent for media opened from outside the thread (e.g. an info card). */
    messageId?: string;
    /** Chat bubbles can be replied to; system cards cannot. */
    canReply: boolean;
    createdAt?: string;
    sender?: MediaSender;
    caption?: string;
}

/** The subset of a ticket message this module reads. */
export interface MediaSourceMessage {
    id: string;
    content?: string | null;
    createdAt: string;
    isSystemMessage?: boolean;
    isInternal?: boolean;
    isDeleted?: boolean;
    attachments?: string[] | null;
    attachmentInfo?: AttachmentInfo[] | null;
    sender?: MediaSender | null;
}

const pathOf = (url: string) => url.split(/[?#]/)[0];

/** Image, video or neither, from the stored path's extension. */
export const mediaKindOf = (url: string): MediaKind | null => {
    if (typeof url !== 'string' || url.startsWith('telegram:')) return null;
    if (isImageUrl(url)) return 'image';
    if (isVideoName(pathOf(url))) return 'video';
    return null;
};

/** Original name when the backend kept it, else the stored file name. */
export const mediaNameOf = (url: string, info?: AttachmentInfo): string => {
    if (info?.name) return info.name;
    const path = pathOf(url);
    return decodeURIComponent(path.substring(path.lastIndexOf('/') + 1)) || 'Lampiran';
};

const captionOf = (message: MediaSourceMessage): string | undefined => {
    if (message.isSystemMessage) return undefined;
    const text = quotableText(message.content);
    return text && !PHOTO_ONLY_PATTERN.test(text) ? text : undefined;
};

/**
 * Every picture and video in the thread, oldest message first and in attachment order within a
 * message. Deleted messages carry no files; internal notes count only for those who may see them.
 */
export function collectTicketMedia(messages: MediaSourceMessage[] | null | undefined, canSeeInternal: boolean): MediaItem[] {
    const ordered = [...(messages ?? [])]
        .filter((m) => !m.isDeleted && (canSeeInternal || !m.isInternal))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    return ordered.flatMap((message) => {
        const infoByPath = new Map((message.attachmentInfo ?? []).map((info) => [info.path, info]));
        const caption = captionOf(message);
        return (message.attachments ?? []).flatMap((stored): MediaItem[] => {
            const kind = mediaKindOf(stored);
            const url = kind ? getAttachmentUrl(stored) : '';
            if (!kind || !url) return [];
            return [{
                url,
                kind,
                name: mediaNameOf(stored, infoByPath.get(stored)),
                messageId: message.id,
                canReply: !message.isSystemMessage,
                createdAt: message.createdAt,
                sender: message.sender ?? undefined,
                caption,
            }];
        });
    });
}

/** Tiles shown in a message's album: up to four, the fourth covered by "+N" when more exist. */
export const ALBUM_MAX_TILES = 4;

export interface AlbumLayout {
    /** Grid variant 1..4: one tile, side by side, one big + two small, 2x2. */
    variant: 1 | 2 | 3 | 4;
    tiles: number;
    /** Count behind the last tile's "+N"; 0 when everything fits. */
    hidden: number;
}

export function albumLayout(count: number): AlbumLayout {
    const tiles = Math.max(0, Math.min(count, ALBUM_MAX_TILES));
    return {
        variant: (Math.max(1, tiles) as AlbumLayout['variant']),
        tiles,
        hidden: Math.max(0, count - ALBUM_MAX_TILES),
    };
}

/** Next index in `count` items, stopping at both ends (no wrap-around, like WhatsApp). */
export function stepIndex(index: number, delta: number, count: number): number {
    if (count <= 0) return 0;
    return Math.min(count - 1, Math.max(0, index + delta));
}

/** 75 -> "1:15", 3725 -> "1:02:05"; empty until the length is known. */
export function formatDuration(seconds: number | null | undefined): string {
    if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

import React from 'react';
import { Download, Eye } from 'lucide-react';
import { getAttachmentUrl } from './utils';
import { readableFileName } from '@/lib/pdf/downloadFile';
import { attachmentKind, extensionOf, type AttachmentInfo } from './attachmentKind';
import { formatFileSize } from '@/lib/file-validation';
import { cn } from '@/lib/utils';
import { MediaAlbumGrid, type AlbumMedia } from './media/MediaAlbumGrid';
import { mediaKindOf, mediaNameOf } from './media/ticketMedia';
import { formKindOf } from '../request-flow/signedFormSources';
import type { ChatFile } from '../request-flow/signedForm';
import { UseAsSignedForm } from '../request-flow/UseAsSignedForm';

interface MessageAttachmentsProps {
    attachments: string[];
    /** Set when these files may become the signed form of an E-Form ticket; internal notes leave it out. */
    messageId?: string;
    /** Original names and sizes, matched to `attachments` by path. */
    attachmentInfo?: AttachmentInfo[] | null;
    /** Opens the media viewer on this picture or video (resolved URL). */
    onImageClick: (url: string) => void;
    onPdfClick?: (url: string, filename: string) => void;
    isRequester: boolean;
    /** Time and ticks laid over the album when nothing else follows it in the bubble. */
    albumOverlay?: React.ReactNode;
}

/** Last path segment, query stripped. */
const fileNameOf = (url: string, fallback: string): string => {
    const path = url.split(/[?#]/)[0];
    const stored = decodeURIComponent(path.substring(path.lastIndexOf('/') + 1));
    // Only PDFs are renamed: a stored random name says nothing, a document deserves a readable one.
    return (stored.toLowerCase().endsWith('.pdf') ? readableFileName(stored, 'Lampiran', Number(fallback.replace(/\D/g, '') || 1) - 1) : stored) || fallback;
};

/** File card: type icon, original name, size; PDFs preview in-app, everything else downloads. */
const FileAttachment: React.FC<{
    fullUrl: string;
    name: string;
    size?: number;
    isRequester: boolean;
    onPreview?: () => void;
}> = ({ fullUrl, name, size, isRequester, onPreview }) => {
    const { Icon, label, tone } = attachmentKind(name);
    const meta = size ? `${label} · ${formatFileSize(size)}` : label;
    const cardClass = cn(
        'w-full max-w-[280px] flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors',
        isRequester
            ? 'bg-slate-100 hover:bg-slate-200/70 border-transparent dark:bg-slate-700/50 dark:hover:bg-slate-700'
            : 'bg-white/10 hover:bg-white/20 border-white/10',
    );
    const body = (
        <>
            <span className={cn('p-2 rounded-md shrink-0', tone)}>
                <Icon className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate" title={name}>{name}</span>
                <span className="block text-[11px] opacity-70">{meta}</span>
            </span>
            {onPreview
                ? <Eye className="w-4 h-4 opacity-60 shrink-0" aria-hidden="true" />
                : <Download className="w-4 h-4 opacity-60 shrink-0" aria-hidden="true" />}
        </>
    );

    if (onPreview) {
        return (
            <button type="button" onClick={onPreview} className={cardClass} aria-label={`Preview ${name}`}>
                {body}
            </button>
        );
    }
    return (
        <a href={fullUrl} download={name} rel="noopener noreferrer" className={cardClass} aria-label={`Download ${name}`}>
            {body}
        </a>
    );
};

export const MessageAttachments: React.FC<MessageAttachmentsProps> = ({ attachments, messageId, attachmentInfo, onImageClick, onPdfClick, isRequester, albumOverlay }) => {
    if (!attachments || attachments.length === 0) return null;

    const infoByPath = new Map((attachmentInfo ?? []).map((info) => [info.path, info]));
    const media: AlbumMedia[] = [];
    const files: React.ReactNode[] = [];
    const forms: ChatFile[] = [];

    attachments.forEach((url, idx) => {
        // Legacy Telegram file ids are not URLs; getAttachmentUrl returns '' for them.
        const fullUrl = typeof url === 'string' ? getAttachmentUrl(url) : '';
        if (!fullUrl) return;
        const info = infoByPath.get(url);
        if (messageId && formKindOf(url, info)) forms.push({ messageId, path: url, name: info?.name || fileNameOf(url, `File ${idx + 1}`) });
        const kind = mediaKindOf(url);
        if (kind) {
            media.push({ url: fullUrl, kind, name: mediaNameOf(url, info) });
            return;
        }
        const name = info?.name || fileNameOf(url, `File ${idx + 1}`);
        const canPreview = extensionOf(url) === '.pdf' && onPdfClick;
        files.push(
            <FileAttachment
                key={`${idx}-${url}`}
                fullUrl={fullUrl}
                name={name}
                size={info?.size}
                isRequester={isRequester}
                onPreview={canPreview ? () => onPdfClick(fullUrl, name) : undefined}
            />,
        );
    });

    if (media.length === 0 && files.length === 0) return null;

    return (
        <>
            {media.length > 0 && (
                <MediaAlbumGrid media={media} onOpen={onImageClick} overlay={files.length === 0 ? albumOverlay : undefined} />
            )}
            {files.length > 0 && <div className="chat-files mt-1.5 first:mt-0.5">{files}</div>}
            <UseAsSignedForm files={forms} onAccent={!isRequester} />
        </>
    );
};

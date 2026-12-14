import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, VideoOff } from 'lucide-react';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { lockBodyScroll, unlockBodyScroll } from '@/lib/scrollLock';
import { useZoomPan } from '../useZoomPan';
import { MediaViewerHeader } from './MediaViewerHeader';
import { MediaImageStage } from './MediaImageStage';
import { MediaViewerVideoPlayer } from './MediaViewerVideoPlayer';
import { MediaFilmstrip } from './MediaFilmstrip';
import { stepIndex, type MediaItem } from './ticketMedia';
import './media-viewer.css';

const ARROW_PAN = 80;
/** A horizontal swipe longer than this (and mostly sideways) moves to the neighbour. */
const SWIPE_MIN_PX = 50;

/** Range sliders (seek, volume) and form fields own arrow/shortcut keys while focused. */
const isInteractiveInput = (target: EventTarget | null) =>
    target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));

/** What a key press does in the viewer; pure so the fit-vs-zoom rule is testable. */
export type ViewerKeyAction = 'prev' | 'next' | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down' | null;

/**
 * Left/right move between items only while the picture is at fit size (or a video is shown);
 * once zoomed in, the arrows pan the picture as they always did.
 */
export function viewerKeyAction(key: string, isZoomedIn: boolean): ViewerKeyAction {
    if (key === 'ArrowLeft') return isZoomedIn ? 'pan-left' : 'prev';
    if (key === 'ArrowRight') return isZoomedIn ? 'pan-right' : 'next';
    if (!isZoomedIn) return null;
    if (key === 'ArrowUp') return 'pan-up';
    if (key === 'ArrowDown') return 'pan-down';
    return null;
}

export interface MediaViewerProps {
    items: MediaItem[];
    index: number;
    onIndexChange: (index: number) => void;
    onClose: () => void;
    /** Scroll the chat to the message the item came from (the viewer closes first). */
    onJumpToMessage?: (messageId: string) => void;
    /** Start a reply to that message, through the chat's own reply action. */
    onReplyToMessage?: (messageId: string) => void;
}

/**
 * Full-screen viewer for every picture and video of a ticket: sender and time, "N dari M",
 * previous/next (buttons, arrows at fit size, swipe), a thumbnail strip, zoom/rotate for pictures,
 * an in-viewer video player, download, jump to the message and reply.
 */
export const MediaViewer: React.FC<MediaViewerProps> = ({ items, index, onIndexChange, onClose, onJumpToMessage, onReplyToMessage }) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const imageRef = useRef<HTMLImageElement>(null);
    const swipe = useRef<{ x: number; y: number } | null>(null);
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const item = items[index];

    const stageSize = useCallback(() => ({ width: stageRef.current?.clientWidth ?? 0, height: stageRef.current?.clientHeight ?? 0 }), []);
    const imageSize = useCallback(() => ({ width: imageRef.current?.offsetWidth ?? 0, height: imageRef.current?.offsetHeight ?? 0 }), []);
    const zoom = useZoomPan(stageSize, imageSize);
    const { view, zoomIn, zoomOut, fit, rotate, panBy, reset } = zoom;
    const isZoomedIn = item?.kind === 'image' && view.scale > 1;

    const go = useCallback((delta: number) => {
        const next = stepIndex(index, delta, items.length);
        if (next !== index) onIndexChange(next);
    }, [index, items.length, onIndexChange]);

    useFocusTrap(dialogRef, { enabled: true, onEscape: onClose });

    // Switching image -> video unmounts zoom/rotate controls, and reaching the first/last item disables
    // a nav button; keep focus inside the dialog so Escape and Tab still work. Runs after useFocusTrap
    // so the trigger element is captured on mount.
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const active = document.activeElement;
        const lost = !active || active === document.body || !dialog.contains(active)
            || (active instanceof HTMLButtonElement && active.disabled);
        if (lost) dialog.focus({ preventScroll: true });
    }, [item?.url, item?.kind, index, items.length]);

    // A new item starts at fit size and upright.
    useEffect(() => { reset(); }, [item?.url, reset]);

    useEffect(() => {
        lockBodyScroll();
        return () => unlockBodyScroll();
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) {
                e.preventDefault();
                e.stopPropagation();
                onClose();
                return;
            }
            if (isInteractiveInput(e.target)) return;
            const action = viewerKeyAction(e.key, isZoomedIn);
            if (action === 'prev') go(-1);
            else if (action === 'next') go(1);
            else if (action === 'pan-left') panBy(ARROW_PAN, 0, true);
            else if (action === 'pan-right') panBy(-ARROW_PAN, 0, true);
            else if (action === 'pan-up') panBy(0, ARROW_PAN, true);
            else if (action === 'pan-down') panBy(0, -ARROW_PAN, true);
            else if (item?.kind !== 'image') return;
            else if (e.key === '+' || e.key === '=') zoomIn();
            else if (e.key === '-') zoomOut();
            else if (e.key === '0') fit();
            else if (e.key === 'r' || e.key === 'R') rotate();
            else return;
            e.preventDefault();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [isZoomedIn, go, panBy, zoomIn, zoomOut, fit, rotate, item?.kind, onClose]);

    if (!item) return null;

    const messageId = item.messageId;
    const onJump = messageId && onJumpToMessage ? () => { onClose(); onJumpToMessage(messageId); } : undefined;
    const onReply = messageId && item.canReply && onReplyToMessage ? () => { onClose(); onReplyToMessage(messageId); } : undefined;

    const onTouchStart = (e: React.TouchEvent) => {
        swipe.current = e.touches.length === 1 && !isZoomedIn ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const onTouchEnd = (e: React.TouchEvent) => {
        const start = swipe.current;
        swipe.current = null;
        const touch = e.changedTouches[0];
        if (!start || !touch || isZoomedIn) return;
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    };

    const failed = failedUrl === item.url;
    const content = (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`Pratinjau ${item.name}`} tabIndex={-1} className="mv">
            <MediaViewerHeader
                item={item}
                position={index + 1}
                total={items.length}
                zoom={item.kind === 'image' ? { percent: Math.round(view.scale * 100), scale: view.scale, zoomIn, zoomOut, fit, rotate } : undefined}
                onJump={onJump}
                onReply={onReply}
                onClose={onClose}
            />

            <div className="mv-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
                {items.length > 1 && (
                    <button type="button" className="mv-nav is-prev" onClick={() => go(-1)} disabled={index === 0} aria-label="Sebelumnya" title="Sebelumnya (←)">
                        <ChevronLeft aria-hidden="true" />
                    </button>
                )}
                {failed ? (
                    <div className="mv-failed">
                        <VideoOff aria-hidden="true" />
                        <p>Browser ini tidak bisa memutar {item.name}.</p>
                        <a href={item.url} download={item.name} target="_blank" rel="noopener noreferrer"><Download aria-hidden="true" />Unduh</a>
                    </div>
                ) : item.kind === 'image' ? (
                    <MediaImageStage key={item.url} src={item.url} alt={item.name} zoom={zoom} stageRef={stageRef} imageRef={imageRef} onBackdropClick={onClose} />
                ) : (
                    <MediaViewerVideoPlayer key={item.url} src={item.url} name={item.name} onError={() => setFailedUrl(item.url)} />
                )}
                {items.length > 1 && (
                    <button type="button" className="mv-nav is-next" onClick={() => go(1)} disabled={index === items.length - 1} aria-label="Berikutnya" title="Berikutnya (→)">
                        <ChevronRight aria-hidden="true" />
                    </button>
                )}
                <p className="mv-hint" aria-hidden="true">
                    <kbd>←</kbd> <kbd>→</kbd> pindah{item.kind === 'image' ? <> · scroll zoom · <kbd>R</kbd> putar</> : <> · <kbd>Spasi</kbd> putar/jeda</>} · <kbd>Esc</kbd> tutup
                </p>
            </div>

            {item.caption && <p className="mv-cap">{item.caption}</p>}
            <MediaFilmstrip items={items} index={index} onSelect={onIndexChange} />
        </div>
    );

    // Portal: true full screen even when opened from inside another modal.
    return createPortal(content, document.body);
};

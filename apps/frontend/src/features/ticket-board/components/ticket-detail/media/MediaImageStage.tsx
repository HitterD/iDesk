import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { useZoomPan } from '../useZoomPan';

type ZoomPan = ReturnType<typeof useZoomPan>;

/** A press that moves less than this is a click (close on the backdrop), not a drag. */
const DRAG_THRESHOLD = 4;

interface MediaImageStageProps {
    src: string;
    alt: string;
    zoom: ZoomPan;
    stageRef: React.RefObject<HTMLDivElement | null>;
    imageRef: React.RefObject<HTMLImageElement | null>;
    onBackdropClick: () => void;
}

/** Point relative to the stage centre, the origin the zoom transform works in. */
const fromCentre = (stage: HTMLElement | null, clientX: number, clientY: number) => {
    const rect = stage?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
};

/**
 * The picture on stage: scroll or pinch to zoom where the cursor is, drag to move a zoomed picture,
 * double-click to switch between fit and 2x. A plain click on the dark area closes the viewer.
 */
export const MediaImageStage: React.FC<MediaImageStageProps> = ({ src, alt, zoom, stageRef, imageRef, onBackdropClick }) => {
    const pointers = useRef(new Map<number, { x: number; y: number }>());
    const gesture = useRef({ moved: 0, pinchDistance: 0, onBackdrop: false });
    const [dragging, setDragging] = useState(false);
    const { view, zoomByWheel } = zoom;

    // Native, non-passive listener: React's onWheel cannot preventDefault the page zoom/scroll.
    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return undefined;
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            zoomByWheel(e.deltaY, fromCentre(stage, e.clientX, e.clientY));
        };
        stage.addEventListener('wheel', onWheel, { passive: false });
        return () => stage.removeEventListener('wheel', onWheel);
    }, [zoomByWheel, stageRef]);

    const onPointerDown = (e: React.PointerEvent) => {
        // Read before capturing: afterwards every event of this pointer targets the stage itself.
        gesture.current.onBackdrop = e.target === e.currentTarget;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        gesture.current.moved = 0;
        if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            gesture.current.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
        }
        setDragging(pointers.current.size === 1 && view.scale > 1);
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const previous = pointers.current.get(e.pointerId);
        if (!previous) return;
        const point = { x: e.clientX, y: e.clientY };
        pointers.current.set(e.pointerId, point);
        gesture.current.moved += Math.hypot(point.x - previous.x, point.y - previous.y);
        if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            if (gesture.current.pinchDistance > 0) {
                const centre = fromCentre(stageRef.current, (a.x + b.x) / 2, (a.y + b.y) / 2);
                zoom.zoomTo(view.scale * (distance / gesture.current.pinchDistance), centre, false);
            }
            gesture.current.pinchDistance = distance;
        } else if (view.scale > 1) {
            zoom.panBy(point.x - previous.x, point.y - previous.y);
        }
    };

    const onPointerUp = (e: React.PointerEvent) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) gesture.current.pinchDistance = 0;
        setDragging(false);
        if (gesture.current.moved < DRAG_THRESHOLD && gesture.current.onBackdrop && pointers.current.size === 0) onBackdropClick();
    };

    return (
        <div
            ref={stageRef}
            className={cn('mv-image-stage', view.scale > 1 && 'is-zoomed', dragging && 'is-dragging')}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(e) => zoom.toggleAt(fromCentre(stageRef.current, e.clientX, e.clientY))}
        >
            <img
                ref={imageRef}
                src={src}
                alt={alt}
                className={cn('mv-img', zoom.animate && 'is-eased')}
                style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.rotation}deg)` }}
                draggable={false}
            />
        </div>
    );
};

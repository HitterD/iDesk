import { useEffect, useRef, useState } from 'react';

interface PdfCanvasViewerProps {
    /** The PDF bytes; a new value re-renders every page. */
    data: ArrayBuffer | null;
    label: string;
    /** Widest a page is drawn, in CSS px. */
    maxWidth?: number;
    /** Draw every page exactly this wide (CSS px), sharp on dense screens; for a frame that zooms and scrolls by itself. */
    width?: number;
}

const MIN_WIDTH = 300;
const SIDE_GUTTER = 28;
const DEFAULT_WIDTH = 640;
const MAX_DENSITY = 2;

/** Draws every page of a PDF onto canvases with pdfjs-dist: nothing depends on the browser's own PDF plugin (no blank iframe). */
export function PdfCanvasViewer({ data, label, maxWidth = 720, width: exactWidth }: PdfCanvasViewerProps) {
    const hostRef = useRef<HTMLDivElement>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const host = hostRef.current;
        if (!host || !data) return undefined;
        let cancelled = false;
        let doc: { destroy: () => Promise<void> } | null = null;
        let render: { cancel: () => void } | null = null;
        setFailed(false);
        (async () => {
            try {
                const pdfjs = await import('pdfjs-dist');
                pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
                // pdfjs transfers the buffer to its worker: hand it a copy so the caller can still save the original bytes.
                const loaded = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
                // Unmounted (or a new version arrived) while the document was loading: free it right away, it was never kept.
                if (cancelled) { void loaded.destroy(); return; }
                doc = loaded;
                host.innerHTML = '';
                const density = exactWidth ? Math.min(MAX_DENSITY, window.devicePixelRatio || 1) : 1;
                const width = exactWidth ?? Math.min(maxWidth, Math.max(MIN_WIDTH, host.clientWidth - SIDE_GUTTER || DEFAULT_WIDTH));
                for (let pageNo = 1; pageNo <= loaded.numPages; pageNo++) {
                    const page = await loaded.getPage(pageNo);
                    const viewport = page.getViewport({ scale: (width * density) / page.getViewport({ scale: 1 }).width });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(viewport.width);
                    canvas.height = Math.round(viewport.height);
                    canvas.className = 'pv-canvas';
                    if (exactWidth) canvas.style.width = `${exactWidth}px`;
                    const context = canvas.getContext('2d');
                    if (context) {
                        const task = page.render({ canvasContext: context, viewport });
                        render = task;
                        await task.promise;
                    }
                    if (cancelled) return;
                    host.appendChild(canvas);
                }
            } catch {
                if (!cancelled) setFailed(true);
            }
        })();
        return () => {
            cancelled = true;
            // Stop the page being drawn and free the document: a closed tab or a new version must not keep working.
            render?.cancel();
            void doc?.destroy();
        };
    }, [data, maxWidth, exactWidth]);

    return (
        <>
            <div ref={hostRef} className="pv-pages" role="img" aria-label={label} />
            {failed && <p className="sp-hint" role="status">Pratinjau tidak dapat digambar. Unduh dokumennya untuk melihat isinya.</p>}
        </>
    );
}

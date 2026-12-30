import { useEffect, useId, useRef, useState } from 'react';
import { NotebookPen } from 'lucide-react';

/**
 * ICT's note under the title of the status bar, so it is read on every tab, also with the side panel closed. One line;
 * a note that does not fit, or has several lines, opens in place.
 */
export function IctNoteLine({ note }: { note: string }) {
    const id = useId();
    const text = useRef<HTMLParagraphElement>(null);
    const [open, setOpen] = useState(false);
    const [isCut, setIsCut] = useState(false);

    useEffect(() => {
        const node = text.current;
        if (!node || open) return;
        const measure = () => setIsCut(node.scrollWidth > node.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [note, open]);

    return (
        <div className={`sbar-note ${open ? 'is-open' : ''}`} data-testid="request-ict-note">
            <span className="sbar-note__k"><NotebookPen aria-hidden="true" />Catatan ICT</span>
            <p ref={text} id={id} tabIndex={open ? 0 : undefined}>{note}</p>
            {(open || isCut || note.includes('\n')) && (
                <button type="button" className="req-link" aria-expanded={open} aria-controls={id} onClick={() => setOpen((prev) => !prev)}>
                    {open ? 'Ringkas' : 'Selengkapnya'}
                </button>
            )}
        </div>
    );
}

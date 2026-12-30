import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Lock, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import './ict-note-card.css';

const MAX_VISIBLE_LINES = 6;
const COPIED_RESET_MS = 2000;

interface IctNoteCardProps {
    note?: string | null;
    /** Chat sits centered under the access event; doc fills the right column of the Dokumen tab. */
    placement: 'chat' | 'doc';
}

function legacyCopy(text: string): boolean {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        document.body.removeChild(textarea);
    }
}

async function copyToClipboard(text: string): Promise<boolean> {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            return legacyCopy(text);
        }
    }
    return legacyCopy(text);
}

/**
 * Dedicated card for ICT's note (`eform.ictNote`), already filtered by the server to requester/ICT/admin only.
 * Not a regular chat bubble and never written to the chat messages table.
 */
export function IctNoteCard({ note, placement }: IctNoteCardProps) {
    const text = note ?? '';
    if (!text.trim()) return null;
    return <IctNoteCardBody key={text} text={text} placement={placement} />;
}

function IctNoteCardBody({ text, placement }: { text: string; placement: IctNoteCardProps['placement'] }) {
    const textId = useId();
    const textRef = useRef<HTMLParagraphElement>(null);
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [wrapsPastLimit, setWrapsPastLimit] = useState(false);
    const [copied, setCopied] = useState(false);

    const explicitLines = text.split('\n').length;
    const hasExplicitOverflow = explicitLines > MAX_VISIBLE_LINES;
    const needsFold = hasExplicitOverflow || wrapsPastLimit;
    const isClamped = needsFold && !expanded;

    useEffect(() => () => {
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    }, []);

    useEffect(() => {
        const node = textRef.current;
        if (!node || expanded) return;
        const measure = () => {
            setWrapsPastLimit(node.scrollHeight > node.clientHeight + 2);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [text, expanded]);

    const handleCopy = async () => {
        const ok = await copyToClipboard(text);
        if (!ok) {
            toast.error('Gagal menyalin catatan ICT');
            return;
        }
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    };

    return (
        <aside
            className={`ict-note-card ict-note-card--${placement}`}
            role="region"
            aria-label="Catatan ICT"
            data-testid="ict-note-card"
        >
            <div className="ict-note-card__head">
                <span className="ict-note-card__ico">
                    <NotebookPen aria-hidden="true" />
                </span>
                <div className="ict-note-card__meta">
                    <span className="ict-note-card__title">Catatan ICT</span>
                    <span className="ict-note-card__badge">
                        <Lock aria-hidden="true" />
                        <span>Hanya Pemohon &amp; ICT</span>
                    </span>
                </div>
                <button
                    type="button"
                    className={`ict-note-card__copy ${copied ? 'is-copied' : ''}`}
                    onClick={() => void handleCopy()}
                    aria-label={copied ? 'Catatan ICT tersalin' : 'Salin Catatan ICT'}
                >
                    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    <span>{copied ? 'Tersalin' : 'Salin'}</span>
                </button>
            </div>
            <div className={`ict-note-card__body-wrap ${isClamped ? 'is-clamped' : ''}`}>
                <p
                    ref={textRef}
                    id={textId}
                    className={`ict-note-card__text ${expanded ? '' : 'is-clamped'}`}
                >
                    {text}
                </p>
            </div>
            {needsFold && (
                <div className="ict-note-card__foot">
                    <button
                        type="button"
                        className="ict-note-card__toggle"
                        aria-expanded={expanded}
                        aria-controls={textId}
                        onClick={() => setExpanded((prev) => !prev)}
                    >
                        <span>{expanded ? 'Ringkas' : 'Selengkapnya'}</span>
                        {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                    </button>
                    {hasExplicitOverflow && (
                        <span className="ict-note-card__lines">
                            {isClamped ? `${MAX_VISIBLE_LINES} dari ${explicitLines} baris` : `${explicitLines} baris`}
                        </span>
                    )}
                </div>
            )}
            <span className="sr-only" aria-live="polite">
                {copied ? 'Catatan ICT tersalin ke papan klip.' : ''}
            </span>
        </aside>
    );
}

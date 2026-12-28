import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, FileText, Image as ImageIcon, Info, Loader2, Maximize2, Minimize2, RotateCw, Trash2, Upload } from 'lucide-react';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import type { FormSource } from '../formSources';
import { twoPageNote, type FinalPreview } from '../useFinalPreview';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const FRAME_PADDING = 24;
const ZOOM = 1.8;

export const Note = ({ children, role = 'status' }: { children: ReactNode; role?: 'status' | 'note' }) => (
    <p className="ga-note" role={role}><Info aria-hidden="true" /><span>{children}</span></p>
);

function FileLine({ source, end }: { source: FormSource; end: ReactNode }) {
    return (
        <>
            <span className="ga-file__ic">{source.image ? <ImageIcon aria-hidden="true" /> : <FileText aria-hidden="true" />}</span>
            <span className="ga-file__t"><b title={source.name}>{source.name}</b><small>{source.meta}</small></span>
            {end}
        </>
    );
}

interface FormPickerProps {
    sources: FormSource[];
    chosen: FormSource | null;
    /** Name of the file being stored right now. */
    saving: string | null;
    error: string | null;
    onPick: (source: FormSource) => void;
    onFiles: (files: File[]) => void;
    /** Takes the chosen form off the ticket again; only on older requests signed in the app. */
    onDiscard?: () => void;
    children?: ReactNode;
}

/** The signed form in use, or the list to pick one from. A file from the chat or the computer is stored on the ticket first. */
export function FormPicker({ sources, chosen, saving, error, onPick, onFiles, onDiscard, children }: FormPickerProps) {
    const [open, setOpen] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const listed = open || !chosen;
    return (
        <div className="req-dialog__field">
            <span id="ga-form-label">Form ber-TTD</span>
            {saving ? (
                <div className="ga-file" role="status"><span className="ga-file__ic"><Loader2 className="sfr-spin" aria-hidden="true" /></span><span className="ga-file__t"><b>{saving}</b><small>Menyimpan ke tiket</small></span></div>
            ) : !listed ? (
                <div className="ga-file">
                    <FileLine source={chosen} end={<>
                        {onDiscard && <button type="button" className="req-btn req-btn--sm req-btn--ghost" aria-label={`Buang ${chosen.name}`} title="Buang file yang salah" onClick={onDiscard}><Trash2 aria-hidden="true" /></button>}
                        <button type="button" className="req-btn req-btn--sm" aria-expanded={false} onClick={() => setOpen(true)}>Ganti<ChevronDown aria-hidden="true" /></button>
                    </>} />
                </div>
            ) : (
                <div className="ga-list" role="radiogroup" aria-labelledby="ga-form-label">
                    {sources.length === 0 && <p className="ga-none">Belum ada form di tiket ini.</p>}
                    {sources.map((source) => {
                        const on = chosen?.key === source.key;
                        return (
                            <button key={source.key} type="button" role="radio" aria-checked={on} className={`ga-file ${on ? 'is-on' : ''}`} onClick={() => { setOpen(false); onPick(source); }}>
                                <FileLine source={source} end={<span className="sfr-file__radio" aria-hidden="true">{on && <Check />}</span>} />
                            </button>
                        );
                    })}
                    <button type="button" className="req-btn req-btn--sm" onClick={() => input.current?.click()}><Upload aria-hidden="true" />Upload dari komputer</button>
                </div>
            )}
            <input ref={input} type="file" multiple hidden accept={ACCEPT} aria-label="File dari komputer"
                onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) { setOpen(false); onFiles(files); } }} />
            {error && <p role="alert" className="req-dialog__error">{error}</p>}
            {children}
        </div>
    );
}

interface PreviewPaneProps {
    shown: FinalPreview | null;
    loading: boolean;
    /** Shown instead of the document: what is missing, or why it was refused. */
    message: string | null;
    failed: boolean;
    onRetry: () => void;
    twoPages: boolean;
    /** Left out for the system form: there is no scan to print on. */
    onLayout?: (twoPages: boolean) => void;
}

/** The document exactly as the server will lock it, with the choice between "on the scan" and two pages. */
export function PreviewPane({ shown, loading, message, failed, onRetry, twoPages, onLayout }: PreviewPaneProps) {
    const [zoomed, setZoomed] = useState(false);
    const [frame, setFrame] = useState<HTMLDivElement | null>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        if (!frame) return undefined;
        const measure = () => { if (frame.clientWidth > 0) setWidth(frame.clientWidth - FRAME_PADDING); };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(frame);
        return () => observer.disconnect();
    }, [frame]);

    const note = twoPageNote(shown?.reason ?? null);
    const forced = Boolean(note);
    const showsTwo = twoPages || shown?.form === 'TWO_PAGE';
    const page = Math.round(width * (zoomed ? ZOOM : 1));
    return (
        <section className="ga-prev" aria-label="Hasil akhir">
            <div className="ga-bar">
                {onLayout ? <div className="sp-seg" role="radiogroup" aria-label="Bentuk dokumen">
                    <button type="button" role="radio" aria-checked={!showsTwo} className={showsTwo ? '' : 'is-on'} disabled={forced} onClick={() => onLayout(false)}>Di atas scan</button>
                    <button type="button" role="radio" aria-checked={showsTwo} className={showsTwo ? 'is-on' : ''} onClick={() => onLayout(true)}>2 halaman</button>
                </div> : <span className="ga-sub">Form sistem</span>}
                <button type="button" className="req-btn req-btn--sm" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>
                    {zoomed ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}{zoomed ? 'Perkecil' : 'Perbesar'}
                </button>
            </div>
            {note && <Note>{note}</Note>}
            <div className={`ga-frame ${loading && shown ? 'is-stale' : ''}`} ref={setFrame} tabIndex={0} aria-label="Preview dokumen" aria-busy={loading}>
                {failed ? (
                    <div className="ga-msg" role="alert"><p>Preview gagal dibuat.</p><button type="button" className="req-btn req-btn--sm" onClick={onRetry}><RotateCw aria-hidden="true" />Coba lagi</button></div>
                ) : message ? <p className="ga-msg" role="status">{message}</p>
                    : shown && width > 0 ? <PdfCanvasViewer data={shown.data} label="Dokumen final" width={page} />
                        : <p className="ga-msg" aria-busy="true"><Loader2 className="sfr-spin" aria-hidden="true" />Menyiapkan preview</p>}
            </div>
        </section>
    );
}

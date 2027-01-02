import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Image as ImageIcon, Info, Loader2, MessageSquare, PenLine, QrCode, Upload } from 'lucide-react';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { TicketActionDialog } from '../../ticket-detail/TicketActionDialog';
import { suggestedCandidate, type ChatFormCandidate } from '../signedFormSources';
import '../signed-form-resolve.css';

export const NOTE_MAX = 500;

export type QrState = { kind: 'match' } | { kind: 'older'; version: number } | { kind: 'other' } | { kind: 'none' };

/** What the QR on the chosen form says about it. Only shown and recorded: it never stops the upload. */
export function qrStateOf(text: string | null, ticketNumber: string, latestVersion: number): QrState {
    const match = text ? /^(.+)\/v(\d+)$/.exec(text.trim()) : null;
    if (!text) return { kind: 'none' };
    // Opened from a list the ticket number may be unknown: then the version alone is compared.
    if (!match || (ticketNumber && match[1] !== ticketNumber)) return { kind: 'other' };
    const version = Number(match[2]);
    return version === latestVersion ? { kind: 'match' } : { kind: 'older', version };
}

function qrText(state: QrState, ticketNumber: string, version: number): string {
    if (state.kind === 'match') return `QR cocok: ${ticketNumber ? `${ticketNumber} ` : ''}v${version}`;
    if (state.kind === 'older') return `QR menunjuk dokumen v${state.version}, terbaru v${version}. Tetap bisa dipakai bila TTD-nya sudah lengkap.`;
    if (state.kind === 'other') return 'QR bukan dari dokumen tiket ini. Tetap bisa dipakai bila TTD-nya sudah lengkap.';
    return 'QR tidak terbaca. Tetap bisa dipakai bila TTD-nya sudah lengkap.';
}

export interface PendingStep { role: 'MANAGER' | 'KADIV' | 'GM'; label: string; name: string; signed: boolean; signedHow?: string }

/** The chosen signed form: a chat attachment (the backend copies it) or a file from the computer. */
export type SignedSource = { from: 'chat'; candidate: ChatFormCandidate } | { from: 'upload'; file: File };

export interface SignedFormResolvePayload {
    source: SignedSource;
    qr: string | null;
    /** Optional note for the history (shown when the QR is not the latest). */
    reason?: string;
}

interface SignedFormResolveDialogProps {
    open: boolean;
    onClose: () => void;
    ticketNumber: string;
    /** Latest document version: a matching QR must name it. */
    version: number;
    approvals: PendingStep[];
    candidates: ChatFormCandidate[];
    viewerName: string;
    /** The bytes of a chat attachment, to preview it and read its QR. */
    loadCandidate: (candidate: ChatFormCandidate) => Promise<File>;
    readQr: (file: File) => Promise<string | null>;
    /** Resolves with the version the document ended on, when it is known. */
    onSubmit: (payload: SignedFormResolvePayload) => Promise<unknown>;
    /** Preselect this file. */
    initialPath?: string;
}

type Preview = { kind: 'pdf'; data: ArrayBuffer } | { kind: 'image'; url: string } | null;

const timeFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const sizeOf = (bytes: number | null) => (bytes == null ? '' : bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);
const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/**
 * Hardware: ICT records the open signatures from a form that was signed on paper (usually sent in the chat). The form
 * becomes the new document version; procurement and installation still follow. An e-form is finished with "Berikan akses".
 */
export function SignedFormResolveDialog(props: SignedFormResolveDialogProps) {
    const { open, onClose, ticketNumber, version: liveVersion, approvals, candidates, viewerName, loadCandidate, readQr, onSubmit } = props;
    // The flow refetches after the import; the dialog keeps talking about the version it opened on.
    const [version] = useState(liveVersion);
    const [source, setSource] = useState<SignedSource | null>(null);
    const [preview, setPreview] = useState<Preview>(null);
    const [reading, setReading] = useState(false);
    const [qr, setQr] = useState<string | null>(null);
    const [qrState, setQrState] = useState<QrState | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    const [finalVersion, setFinalVersion] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const pick = useRef(0);

    const fromRequester = candidates.filter((c) => c.fromRequester);
    const others = candidates.filter((c) => !c.fromRequester);
    const open_ = approvals.filter((a) => !a.signed);
    const qrOff = Boolean(source && qrState && qrState.kind !== 'match');
    const ready = Boolean(source) && !reading && !loadError;

    const choose = async (next: SignedSource) => {
        const ticket = ++pick.current;
        setSource(next);
        setPreview(null);
        setQr(null);
        setQrState(null);
        setLoadError(null);
        setReading(true);
        try {
            const file = next.from === 'upload' ? next.file : await loadCandidate(next.candidate);
            if (ticket !== pick.current) return;
            setPreview(isPdf(file) ? { kind: 'pdf', data: await file.arrayBuffer() } : { kind: 'image', url: URL.createObjectURL(file) });
            const text = await readQr(file).catch(() => null);
            if (ticket !== pick.current) return;
            setQr(text);
            setQrState(qrStateOf(text, ticketNumber, version));
        } catch {
            if (ticket === pick.current) setLoadError('Berkas tidak bisa dibuka. Pilih berkas lain atau unggah dari komputer.');
        } finally {
            if (ticket === pick.current) setReading(false);
        }
    };

    // Preselect the requester's newest file: that is nearly always the signed form. The chat may still be loading
    // when the dialog opens, so this waits for it; a file already chosen is never replaced.
    const suggested = props.initialPath ? candidates.find((c) => c.path === props.initialPath) : suggestedCandidate(candidates);
    useEffect(() => {
        if (open && suggested && pick.current === 0) void choose({ from: 'chat', candidate: suggested });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, suggested?.path]);

    useEffect(() => () => { if (preview?.kind === 'image') URL.revokeObjectURL(preview.url); }, [preview]);

    const sourceLabel = source?.from === 'chat'
        ? `${source.candidate.name} · dari ${source.candidate.senderName}, ${timeFmt.format(new Date(source.candidate.createdAt))}`
        : source ? `${source.file.name} · diunggah dari komputer` : '';

    const submit = async () => {
        if (!source) return;
        setBusy(true);
        setError(null);
        try {
            const saved = await onSubmit({ source, qr, ...(reason.trim() ? { reason: reason.trim() } : {}) });
            setFinalVersion(typeof saved === 'number' ? saved : null);
            setDone(true);
            window.setTimeout(onClose, 1100);
        } catch (err) {
            setError(getApiErrorMessage(err, 'Gagal menyimpan. Coba lagi.'));
        } finally {
            setBusy(false);
        }
    };

    const card = (c: ChatFormCandidate) => {
        const on = source?.from === 'chat' && source.candidate.path === c.path;
        return (
            <button key={c.path} type="button" role="radio" aria-checked={on} className={`sfr-file ${on ? 'is-on' : ''}`} onClick={() => void choose({ from: 'chat', candidate: c })}>
                <span className={`sfr-file__ic sfr-file__ic--${c.kind}`}>{c.kind === 'pdf' ? <FileText aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}</span>
                <span className="sfr-file__txt">
                    <b title={c.name}>{c.name}</b>
                    <span>{c.senderName} · {timeFmt.format(new Date(c.createdAt))}{c.size != null ? ` · ${sizeOf(c.size)}` : ''}</span>
                </span>
                {c.fromRequester && <em className="sfr-tag">Pemohon</em>}
                {c.internal && <em className="sfr-tag sfr-tag--muted">Catatan internal</em>}
                <span className="sfr-file__radio" aria-hidden="true">{on && <Check />}</span>
            </button>
        );
    };

    return (
        <TicketActionDialog open={open} onClose={onClose} title="Simpan form ber-TTD" busy={busy} className="sfr-dialog">
            <div className="ticket-action-inner req-dialog sfr">
                <div className="sfr-head">
                    <h2>Simpan form ber-TTD</h2>
                    <p className="req-dialog__intro">Pakai form yang sudah ditandatangani. Pengadaan dan pemasangan berjalan seperti biasa setelahnya.</p>
                </div>

                {done ? (
                    <div className="sfr-done" role="status">
                        <span className="sfr-done__ic"><Check aria-hidden="true" /></span>
                        <b>Form ber-TTD tersimpan</b>
                        <span>{finalVersion ? `Dokumen v${finalVersion}` : 'Dokumen'} tersimpan dan tercatat di Aktivitas.</span>
                    </div>
                ) : (
                    <div className="req-dialog__body sfr-body sfr-body--split">
                        <section className="sfr-pick" aria-label="Pilih form ber-TTD">
                            <h3><MessageSquare aria-hidden="true" />Dari chat tiket ini</h3>
                            <div role="radiogroup" aria-label="Lampiran chat" className="sfr-files">
                                {fromRequester.map(card)}
                                {others.map(card)}
                                {candidates.length === 0 && <p className="req-dialog__hint">Belum ada PDF atau gambar di chat tiket ini.</p>}
                            </div>
                            <button type="button" className={`sfr-upload ${source?.from === 'upload' ? 'is-on' : ''}`} onClick={() => fileInput.current?.click()}>
                                <Upload aria-hidden="true" />
                                <span><b>{source?.from === 'upload' ? source.file.name : 'Unggah dari komputer'}</b><span>PDF, PNG atau JPG, maks 10 MB</span></span>
                            </button>
                            <input ref={fileInput} type="file" hidden accept="application/pdf,image/png,image/jpeg" aria-label="Berkas form ber-TTD"
                                onChange={(e) => { const f = e.target.files?.[0]; if (f) void choose({ from: 'upload', file: f }); e.target.value = ''; }} />
                        </section>

                        <section className="sfr-check" aria-label="Pratinjau dan pemeriksaan">
                            <div className={`sfr-preview ${reading ? 'is-reading' : ''}`}>
                                {!source && <p className="sfr-preview__empty">Pilih berkas untuk melihat isinya di sini.</p>}
                                {preview?.kind === 'pdf' && <PdfCanvasViewer data={preview.data} label={sourceLabel} maxWidth={420} />}
                                {preview?.kind === 'image' && <img src={preview.url} alt={sourceLabel} />}
                                {reading && <span className="sfr-scan" aria-hidden="true" />}
                            </div>

                            <div className="sfr-verdict" aria-live="polite">
                                {reading && <p className="sfr-pill sfr-pill--wait"><Loader2 className="sfr-spin" aria-hidden="true" />Membaca QR…</p>}
                                {!reading && loadError && <p role="alert" className="sfr-pill sfr-pill--warn"><Info aria-hidden="true" />{loadError}</p>}
                                {!reading && qrState && (
                                    <p className={`sfr-pill ${qrState.kind === 'match' ? 'sfr-pill--ok' : 'sfr-pill--info'}`}>
                                        {qrState.kind === 'match' ? <QrCode aria-hidden="true" /> : <Info aria-hidden="true" />}{qrText(qrState, ticketNumber, version)}
                                    </p>
                                )}
                            </div>

                            <div className="sfr-sign">
                                <h3><PenLine aria-hidden="true" />Tanda tangan yang dicatat</h3>
                                <ul>
                                    {approvals.map((a) => (
                                        <li key={a.role} className={a.signed ? 'is-signed' : 'is-new'}>
                                            <span className="sfr-sign__dot" aria-hidden="true">{a.signed ? <Check /> : <PenLine />}</span>
                                            <span><b>{a.label}: {a.name}</b>
                                                <span>{a.signed ? `Sudah ditandatangani ${a.signedHow ?? 'di aplikasi'}` : `Dicatat TTD kertas, diimpor oleh ${viewerName}`}</span></span>
                                        </li>
                                    ))}
                                </ul>
                                {open_.length === 0 && <p className="req-dialog__hint">Semua tanda tangan sudah lengkap.</p>}
                            </div>

                            <div className={`sfr-reason ${qrOff ? 'is-open' : ''}`} aria-hidden={!qrOff}>
                                <div>
                                    <label className="req-dialog__field">
                                        <span>Catatan (tidak wajib)</span>
                                        <textarea aria-label="Catatan impor" tabIndex={qrOff ? 0 : -1} value={reason} maxLength={NOTE_MAX}
                                            placeholder="Contoh: GM tanda tangan di form yang dicetak pemohon sebelum TTD atasan tercatat."
                                            onChange={(e) => setReason(e.target.value)} />
                                    </label>
                                </div>
                            </div>
                        </section>
                    </div>
                )}

                {!done && (
                    <div className="req-dialog__foot sfr-foot">
                        {error && <p role="alert" className="req-dialog__error sfr-foot__err">{error}</p>}
                        <button type="button" className="req-btn" onClick={onClose} disabled={busy}>Batal</button>
                        <button type="button" className="req-btn req-btn--primary req-btn--navy" disabled={!ready || busy} onClick={() => void submit()}>
                            {busy ? <><Loader2 className="sfr-spin" aria-hidden="true" />Menyimpan…</> : <><Check aria-hidden="true" />Simpan form ber-TTD</>}
                        </button>
                    </div>
                )}
            </div>
        </TicketActionDialog>
    );
}

/** The approvals of a flow as the dialog lists them. */
export function pendingSteps(approvals: { role: 'MANAGER' | 'KADIV' | 'GM'; label: string; name: string; signed: boolean }[] | undefined): PendingStep[] {
    return (approvals ?? []).map((a) => ({ role: a.role, label: a.label, name: a.name, signed: a.signed }));
}

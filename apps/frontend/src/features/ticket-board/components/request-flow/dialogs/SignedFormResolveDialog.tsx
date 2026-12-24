import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileText, Image as ImageIcon, Info, Loader2, MessageSquare, PenLine, QrCode, ShieldCheck, Upload } from 'lucide-react';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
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
const NOTE_MIN = 10;
const NO_CREDENTIAL_KINDS = ['SYNOLOGY_NAS', 'WEBSITE'];

export interface PendingStep { role: 'MANAGER' | 'GM'; label: string; name: string; signed: boolean; signedHow?: string }

/** The chosen signed form: a chat attachment (the backend copies it) or a file from the computer. */
export type SignedSource = { from: 'chat'; candidate: ChatFormCandidate } | { from: 'upload'; file: File };

export interface SignedFormResolvePayload {
    source: SignedSource;
    qr: string | null;
    /** Optional note for the history (shown when the QR is not the latest). */
    reason?: string;
    fulfill: Record<string, unknown>;
    /** An access document ICT already sent in the chat (e.g. the VPN letter), kept with the final step. */
    accessAttachmentPath?: string;
}

interface SignedFormResolveDialogProps {
    open: boolean;
    onClose: () => void;
    ticketNumber: string;
    /** Latest document version: a matching QR must name it. */
    version: number;
    formType: string;
    endDate?: string | null;
    approvals: PendingStep[];
    candidates: ChatFormCandidate[];
    viewerName: string;
    /** The bytes of a chat attachment, to preview it and read its QR. */
    loadCandidate: (candidate: ChatFormCandidate) => Promise<File>;
    readQr: (file: File) => Promise<string | null>;
    /** Resolves with the version the document ended on, when it is known. */
    onSubmit: (payload: SignedFormResolvePayload) => Promise<unknown>;
    /** The form is already on the document (only the access step is left): it can no longer be swapped here. */
    formSaved?: boolean;
    /**
     * E-Form: after the form, record the access and resolve (step 2). Hardware: the form only closes the signatures
     * (procurement and installation still follow), so the dialog ends at step 1.
     */
    withAccessStep?: boolean;
    /** Preview only: open on this step / preselect this file. */
    initialStep?: 1 | 2;
    initialPath?: string;
}

type Preview = { kind: 'pdf'; data: ArrayBuffer } | { kind: 'image'; url: string } | null;

const timeFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const sizeOf = (bytes: number | null) => (bytes == null ? '' : bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);
const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/**
 * ICT finishes an approval-stage request with the signed form that arrived another way (usually the chat):
 * 1) pick and check the signed form, which becomes the new document version and records the open signatures as paper;
 * 2) record the access given, then the ticket is resolved. Nothing is skipped without a signed document.
 */
export function SignedFormResolveDialog(props: SignedFormResolveDialogProps) {
    const { open, onClose, ticketNumber, version: liveVersion, formType, endDate, approvals, candidates, viewerName, loadCandidate, readQr, onSubmit, withAccessStep = true, formSaved = false } = props;
    // The flow refetches after the import; the dialog keeps talking about the version it opened on.
    const [version] = useState(liveVersion);
    const [step, setStep] = useState<1 | 2>(props.initialStep ?? 1);
    const [source, setSource] = useState<SignedSource | null>(null);
    const [preview, setPreview] = useState<Preview>(null);
    const [reading, setReading] = useState(false);
    const [qr, setQr] = useState<string | null>(null);
    const [qrState, setQrState] = useState<QrState | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [mode, setMode] = useState<'CREDENTIALS' | 'NO_CREDENTIALS'>(NO_CREDENTIAL_KINDS.includes(formType) ? 'NO_CREDENTIALS' : 'CREDENTIALS');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [note, setNote] = useState('');
    const [expires, setExpires] = useState(endDate ? endDate.slice(0, 10) : '');
    const [accessPath, setAccessPath] = useState<string | null>(null);
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    const [finalVersion, setFinalVersion] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const pick = useRef(0);

    const fromRequester = candidates.filter((c) => c.fromRequester);
    const others = candidates.filter((c) => !c.fromRequester);
    const accessFiles = candidates.filter((c) => !c.fromRequester && c.kind === 'pdf');
    const open_ = approvals.filter((a) => !a.signed);
    const qrOff = Boolean(source && qrState && qrState.kind !== 'match');
    const step1Ready = Boolean(source) && !reading && !loadError;
    const step2Ready = (mode === 'CREDENTIALS' ? username.trim() !== '' && password !== '' : note.trim().length >= NOTE_MIN)
        && Boolean(signature && (signature.useSavedSignature || signature.signatureData));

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
        if (props.initialStep === 2 && accessFiles[0]) setAccessPath(accessFiles[0].path);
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
        const fulfill: Record<string, unknown> = withAccessStep ? { mode, ...toSignaturePayload(signature), complete: true, ...(expires ? { accessExpiresAt: expires } : {}) } : {};
        if (withAccessStep && mode === 'CREDENTIALS') Object.assign(fulfill, { username: username.trim(), password });
        if (withAccessStep && note.trim()) fulfill.note = note.trim();
        try {
            const saved = await onSubmit({ source, qr, ...(reason.trim() ? { reason: reason.trim() } : {}), fulfill, ...(withAccessStep && accessPath ? { accessAttachmentPath: accessPath } : {}) });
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
        <TicketActionDialog open={open} onClose={onClose} title={withAccessStep ? 'Selesaikan dengan form ber-TTD' : 'Simpan form ber-TTD'} busy={busy} className="sfr-dialog">
            <div className="ticket-action-inner req-dialog sfr">
                <div className="sfr-head">
                    <h2>{withAccessStep ? 'Selesaikan dengan form ber-TTD' : 'Simpan form ber-TTD'}</h2>
                    <p className="req-dialog__intro">{withAccessStep ? 'Pakai form yang sudah ditandatangani, lalu catat akses yang diberikan.' : 'Pakai form yang sudah ditandatangani. Pengadaan dan pemasangan berjalan seperti biasa setelahnya.'}</p>
                    {withAccessStep && <ol className="sfr-steps" aria-label="Langkah">
                        <li className={step === 1 ? 'is-cur' : 'is-done'}><span>{step === 1 ? '1' : <Check aria-hidden="true" />}</span>Dokumen ber-TTD</li>
                        <li className={step === 2 ? 'is-cur' : ''}><span>2</span>Pemberian akses</li>
                    </ol>}
                    {formSaved && (
                        <p className="sfr-pill sfr-pill--info" role="status">
                            <Info aria-hidden="true" />Form ber-TTD ini sudah tersimpan di dokumen dan tidak bisa diganti di sini. Tinggal pemberian akses.
                        </p>
                    )}
                </div>

                {done ? (
                    <div className="sfr-done" role="status">
                        <span className="sfr-done__ic"><Check aria-hidden="true" /></span>
                        <b>{withAccessStep ? 'Tiket diselesaikan' : 'Form ber-TTD tersimpan'}</b>
                        <span>{finalVersion ? `Dokumen v${finalVersion}` : 'Dokumen'} tersimpan dan tercatat di Aktivitas.</span>
                    </div>
                ) : step === 1 ? (
                    <div className="req-dialog__body sfr-body sfr-body--split" key="s1">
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
                                        <span>Catatan (opsional)</span>
                                        <textarea aria-label="Catatan impor" tabIndex={qrOff ? 0 : -1} value={reason} maxLength={NOTE_MAX}
                                            placeholder="Contoh: GM tanda tangan di form yang dicetak pemohon sebelum TTD atasan tercatat."
                                            onChange={(e) => setReason(e.target.value)} />
                                    </label>
                                </div>
                            </div>
                        </section>
                    </div>
                ) : (
                    <div className="req-dialog__body sfr-body" key="s2">
                        <div className="sfr-chosen">
                            <span className="sfr-chosen__ic"><ShieldCheck aria-hidden="true" /></span>
                            <span><b>Dokumen v{version + 1} · Impor kertas</b><span>{sourceLabel}</span></span>
                            {!formSaved && <button type="button" className="req-btn req-btn--sm req-btn--ghost" onClick={() => setStep(1)}>Ganti</button>}
                        </div>

                        <div role="radiogroup" aria-label="Cara memberi akses" className="req-dialog__seg">
                            {([['CREDENTIALS', 'Dengan kredensial'], ['NO_CREDENTIALS', 'Tanpa kredensial']] as const).map(([m, text]) => (
                                <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'is-on' : ''} onClick={() => setMode(m)}>{text}</button>
                            ))}
                        </div>
                        {mode === 'CREDENTIALS' && (
                            <div className="req-dialog__row">
                                <label className="req-dialog__field"><span>Username</span><input aria-label="Username" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
                                <label className="req-dialog__field"><span>Password</span><input aria-label="Password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
                            </div>
                        )}
                        <label className="req-dialog__field">
                            <span>{mode === 'CREDENTIALS' ? 'Catatan untuk pemohon (opsional)' : `Catatan: apa yang sudah dilakukan (minimal ${NOTE_MIN} karakter)`}</span>
                            <textarea aria-label="Catatan" value={note} onChange={(e) => setNote(e.target.value)} />
                        </label>
                        <div className="req-dialog__row">
                            <label className="req-dialog__field">
                                <span>Akses berakhir pada</span>
                                <input type="date" aria-label="Akses berakhir pada" value={expires} onChange={(e) => setExpires(e.target.value)} />
                            </label>
                            <div className="req-dialog__field">
                                <span>Dokumen akses dari chat (opsional)</span>
                                <div className="sfr-chips" role="radiogroup" aria-label="Dokumen akses">
                                    {accessFiles.length === 0 && <small className="req-dialog__hint">Tidak ada PDF dari ICT di chat.</small>}
                                    {accessFiles.map((f) => (
                                        <button key={f.path} type="button" role="radio" aria-checked={accessPath === f.path} className={`sfr-chip ${accessPath === f.path ? 'is-on' : ''}`}
                                            onClick={() => setAccessPath(accessPath === f.path ? null : f.path)} title={f.name}>
                                            {accessPath === f.path ? <Check aria-hidden="true" /> : <FileText aria-hidden="true" />}<span>{f.name}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <SignaturePicker signerName={viewerName} submitActionLabel="Simpan & Resolved" onChange={setSignature} />
                        <div className="sfr-audit">
                            <b>Yang dicatat di Aktivitas</b>
                            <ul>
                                <li>Dokumen v{version + 1} dari {source?.from === 'chat' ? `pesan ${source.candidate.senderName}` : 'unggahan komputer'}, diimpor oleh {viewerName}</li>
                                {open_.map((a) => <li key={a.role}>{a.label} ({a.name}) ditandai TTD kertas</li>)}
                                {qrState && qrState.kind !== 'match' && <li>{qrState.kind === 'older' ? `QR dokumen v${qrState.version}` : qrState.kind === 'other' ? 'QR bukan dari tiket ini' : 'QR tidak terbaca'}{reason.trim() ? `, catatan: “${reason.trim()}”` : ''}</li>}
                                <li>Akses diberikan, konfirmasi pemohon dilewati, tiket Resolved</li>
                            </ul>
                        </div>
                    </div>
                )}

                {!done && (
                    <div className="req-dialog__foot sfr-foot">
                        {error && <p role="alert" className="req-dialog__error sfr-foot__err">{error}</p>}
                        {step === 1 ? (
                            <>
                                <button type="button" className="req-btn" onClick={onClose}>Batal</button>
                                {withAccessStep ? (
                                    <button type="button" className="req-btn req-btn--primary req-btn--navy" disabled={!step1Ready} onClick={() => setStep(2)}>
                                        Lanjut: pemberian akses<ArrowRight aria-hidden="true" />
                                    </button>
                                ) : (
                                    <button type="button" className="req-btn req-btn--primary req-btn--navy" disabled={!step1Ready || busy} onClick={() => void submit()}>
                                        {busy ? <><Loader2 className="sfr-spin" aria-hidden="true" />Menyimpan…</> : <><Check aria-hidden="true" />Simpan form ber-TTD</>}
                                    </button>
                                )}
                            </>
                        ) : (
                            <>
                                {formSaved
                                    ? <button type="button" className="req-btn" onClick={onClose} disabled={busy}>Tutup</button>
                                    : <button type="button" className="req-btn" onClick={() => setStep(1)} disabled={busy}><ArrowLeft aria-hidden="true" />Kembali</button>}
                                <button type="button" className="req-btn req-btn--primary req-btn--green" disabled={!step2Ready || busy} onClick={() => void submit()}>
                                    {busy ? <><Loader2 className="sfr-spin" aria-hidden="true" />Menyimpan…</> : <><Check aria-hidden="true" />Simpan &amp; Resolved</>}
                                </button>
                            </>
                        )}
                    </div>
                )}
            </div>
        </TicketActionDialog>
    );
}

/** The approvals of a flow as the dialog lists them. */
export function pendingSteps(approvals: { role: 'MANAGER' | 'GM'; label: string; name: string; signed: boolean }[] | undefined): PendingStep[] {
    return (approvals ?? []).map((a) => ({ role: a.role, label: a.label, name: a.name, signed: a.signed }));
}

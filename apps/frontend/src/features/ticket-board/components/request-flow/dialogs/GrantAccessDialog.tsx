import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Plus } from 'lucide-react';
import { IsoDatePicker } from '@/components/ui/IsoDatePicker';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { useSavedSignature } from '@/features/settings/hooks/useSavedSignature';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { TicketActionDialog } from '../../ticket-detail/TicketActionDialog';
import type { RequestFlowView } from '../flowTypes';
import { isStored, paperWarning, type FormSource, type StoredSource } from '../formSources';
import { useFinalPreview, useSignedFormReading } from '../useFinalPreview';
import { AccessDataFields } from './AccessDataFields';
import { accessEndRules, accessMissing, accessPayload, asksCredentials, emptyAccessData, isVpn, withPrevious, type AccessData } from './accessData';
import { FormPicker, Note, PreviewPane } from './GrantAccessParts';
import '../signed-form-resolve.css';
import './grant-access.css';

const NOTE_MAX = 2000;
/** Same limits as the server (`repair-document.dto.ts`). */
const REASON_MIN = 5;
const REASON_MAX = 500;
/** The saved signature as the picker would hand it over. */
const SAVED_SIGNATURE = { useSavedSignature: true, signatureSource: 'saved' };

interface GrantAccessDialogProps {
    view: RequestFlowView;
    ticketId: string;
    ticketNumber: string;
    signerName: string;
    /** Stored forms first, then what the chat still holds. */
    sources: FormSource[];
    /** What was given before: server and username after a reported issue, the password too when correcting the document. */
    previousAccess?: Partial<AccessData> | null;
    /** "Perbaiki dokumen": the final version on screen is replaced by a new one, with a reason; the ticket stays as it is. */
    repair?: { version: number; /** The form that version was made from. */ sourceKey?: string };
    /** Stores a file from the chat or the computer on the ticket and returns it as a form that can be used. */
    onStore: (from: FormSource | File[]) => Promise<StoredSource>;
    /** Older requests signed in the app: takes a wrong file back. */
    onDiscard?: (uploadId: string) => Promise<unknown>;
    /** VPN 2027 reminder action: lets ICT request a new signed form if only 2 columns were uploaded. */
    onRequestRevision?: () => void;
    onSubmit: (body: Record<string, unknown>) => Promise<unknown>;
    onClose: () => void;
}

/**
 * "Berikan akses": pick the signed form, fill in the access, see the final document as it will be locked, and finish.
 * The document is always made by the server, for the preview and for the save alike.
 */
export function GrantAccessDialog({ view, ticketId, ticketNumber, signerName, sources, previousAccess, repair, onStore, onDiscard, onRequestRevision, onSubmit, onClose }: GrantAccessDialogProps) {
    const formType = view.eform?.formType ?? '';
    const vpn = isVpn(formType);
    const asksAccess = asksCredentials(formType);
    const issue = view.accessIssue;
    const endRules = accessEndRules(formType, view.eform?.startDate);
    const title = repair ? 'Perbaiki dokumen' : issue ? 'Perbaiki akses' : 'Berikan akses';
    const saved = useSavedSignature();

    const [picked, setPicked] = useState<StoredSource | null>(null);
    const [storing, setStoring] = useState<string | null>(null);
    const [storeError, setStoreError] = useState<string | null>(null);
    const [access, setAccess] = useState<AccessData>(() => emptyAccessData(formType));
    const [ends, setEnds] = useState(view.eform?.endDate?.slice(0, 10) ?? '');
    const [note, setNote] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const [signAgain, setSignAgain] = useState(false);
    const [twoPages, setTwoPages] = useState(false);
    /** The forms whose own end date nobody knows, and what ICT read on each. */
    const [paperEnds, setPaperEnds] = useState<Record<string, { date: string; none: boolean }>>({});
    const [pane, setPane] = useState<'form' | 'preview'>('form');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (previousAccess) setAccess((now) => withPrevious(now, previousAccess));
    }, [previousAccess]);

    // The form on screen stays the one ICT looks at, also when the requester sends another one meanwhile.
    const stored = sources.filter(isStored);
    const first = stored.find((s) => s.key === repair?.sourceKey) ?? stored[0] ?? null;
    useEffect(() => { if (!picked && first && !storing) setPicked(first); }, [picked, first, storing]);
    const chosen = storing ? null : picked;

    const { reading, failed: unreadable, retry: readAgain } = useSignedFormReading(ticketId, chosen, vpn);
    const paperEnd = chosen ? paperEnds[chosen.key] : undefined;
    const signed: Record<string, unknown> | null = saved.hasSignature && !signAgain
        ? SAVED_SIGNATURE
        : signature && (signature.useSavedSignature || signature.signatureData) ? toSignaturePayload(signature) : null;

    const system = chosen?.kind === 'system';
    const document = useMemo(() => (chosen?.kind === 'system' ? { systemForm: true, accessExpiresAt: ends } : chosen && reading ? {
        ...(chosen.kind === 'upload' ? { uploadId: chosen.uploadId } : { scanVersion: chosen.version }),
        layout: twoPages ? 'TWO_PAGE' : 'AUTO',
        ...(reading.position ? { position: reading.position } : {}),
        ...(reading.qr ? { paperQr: reading.qr.slice(0, 200) } : {}),
        ...(paperEnd?.none ? { paperEndDate: '' } : paperEnd?.date ? { paperEndDate: paperEnd.date } : {}),
        accessExpiresAt: ends,
    } : null), [chosen, reading, twoPages, paperEnd, ends]);
    // A VPN always has an end date: without one there is no document to show.
    const needsEnd = vpn && !ends;
    // An e-mail account's username and password are not on the document, so they are not sent for its preview either.
    const { saveForNext: _next, ...previewSignature } = signed ?? {};
    const { state, shown, retry } = useFinalPreview(ticketId, document && !needsEnd ? {
        ...document, ...previewSignature,
        ...(vpn ? { server: access.server.trim(), username: access.username.trim(), ...(access.passwordKept ? { passwordKept: true } : { password: access.password }) } : {}),
    } : null);

    const asksPaperEnd = state.status === 'ready' && state.preview.reason === 'PAPER_END_UNKNOWN';
    useEffect(() => {
        if (asksPaperEnd && chosen) setPaperEnds((all) => (all[chosen.key] ? all : { ...all, [chosen.key]: { date: '', none: false } }));
    }, [asksPaperEnd, chosen]);
    const readPaperEnd = (next: { date: string; none: boolean }) => chosen && setPaperEnds((all) => ({ ...all, [chosen.key]: next }));

    // An older e-mail ticket may have no login stored: its document can be corrected without one (Q22).
    const loginLeftOut = Boolean(repair && !vpn && !view.eform?.hasCredentials && !access.username.trim() && !access.password);
    const refusal = state.status === 'error' ? state.message : null;
    const missing = !chosen ? 'Pilih form ber-TTD'
        : (asksAccess && !loginLeftOut ? accessMissing(formType, access, '', ends) : null)
        ?? (paperEnd && !paperEnd.none && !paperEnd.date ? 'Isi tanggal berakhir yang tertulis di form' : null)
        ?? (signed ? null : 'Bubuhkan tanda tangan, lalu tekan "Simpan & kunci"')
        ?? refusal
        ?? (repair && reason.trim().length < REASON_MIN ? 'Isi alasan perbaikan' : null);

    const store = async (from: FormSource | File[]) => {
        setStoreError(null);
        setStoring(Array.isArray(from) ? from.map((f) => f.name).join(', ') : from.name);
        try {
            setPicked(await onStore(from));
        } catch (err) {
            setStoreError(getApiErrorMessage(err, 'Form gagal disimpan. Coba lagi.'));
        } finally {
            setStoring(null);
        }
    };

    const discard = async (form: StoredSource & { kind: 'upload' }) => {
        setStoreError(null);
        try {
            await onDiscard!(form.uploadId);
            setPicked(null);
        } catch (err) {
            setStoreError(getApiErrorMessage(err, 'Form gagal dibuang. Coba lagi.'));
        }
    };

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const { mode, ...login } = asksAccess && !loginLeftOut ? accessPayload(access) : { mode: 'NO_CREDENTIALS' };
            await onSubmit(repair
                ? { ...login, ...document, ...signed, reason: reason.trim(), replacesVersion: repair.version }
                : { mode, ...login, ...document, ...signed, ...(note?.trim() ? { note: note.trim() } : {}) });
        } catch (err) {
            setError(getApiErrorMessage(err, 'Gagal menyimpan. Coba lagi.'));
            setBusy(false);
        }
    };

    const open = (view.approvals ?? []).filter((a) => !a.signed);
    const recordsSignatures = view.eform?.approvalMode === 'IN_APP' && (view.phase === 'appr_mgr' || view.phase === 'appr_gm') && open.length > 0;
    const warning = chosen && !system && reading ? paperWarning(reading.qr, ticketNumber, formType) : null;
    const showVpn2027Reminder = view.signerRuleVersion === 'VPN_2027' && !system;
    const lastFinal = [...view.revisions].sort((a, b) => b.version - a.version).find((r) => r.kind === 'FIN');
    const replaces = repair ? repair.version : issue ? lastFinal?.version : undefined;
    const next = (repair?.version ?? view.documentVersion) + 1;
    const message = storing ? 'Menyimpan form ke tiket' : !chosen ? 'Pilih form untuk melihat hasilnya.' : needsEnd && reading ? 'Isi tanggal berakhir untuk melihat hasilnya.' : refusal;

    return (
        <TicketActionDialog open onClose={onClose} title={title} busy={busy} className="ga-dialog">
            <div className="ticket-action-inner req-dialog ga" data-pane={pane}>
                <div className="ga-head">
                    <h2>{title}</h2>
                    <span>{view.eform?.documentNumber}{replaces ? ` · v${replaces} menjadi v${next}` : ''}</span>
                    <div className="ga-tabs" role="tablist" aria-label="Bagian">
                        {(['form', 'preview'] as const).map((k) => (
                            <button key={k} type="button" role="tab" aria-selected={pane === k} className={pane === k ? 'is-on' : ''} onClick={() => setPane(k)}>{k === 'form' ? 'Isian' : 'Hasil akhir'}</button>
                        ))}
                    </div>
                </div>
                <div className="ga-body">
                    <fieldset className="ga-form" disabled={busy}>
                        {showVpn2027Reminder && (
                            <div className="ga-reminder" role="note">
                                <b>Periksa 3 kolom TTD: Kadep, Kadiv, GM.</b>
                                <p>Periksa tanda tangan yang wajib sesuai jabatan pemohon. Jika form hanya berisi 2 kolom, tentukan apakah perlu unggah ulang.</p>
                                {onRequestRevision && (
                                    <button type="button" className="req-btn req-btn--sm" onClick={onRequestRevision}>
                                        Minta unggah ulang
                                    </button>
                                )}
                            </div>
                        )}
                        {issue && <Note role="note">{issue.byName ? `${issue.byName}: ` : ''}{issue.note}</Note>}
                        <FormPicker sources={sources} chosen={chosen} saving={storing} error={storeError} onFiles={(files) => void store(files)}
                            onDiscard={onDiscard && chosen?.kind === 'upload' ? () => void discard(chosen) : undefined}
                            onPick={(source) => { if (isStored(source)) setPicked(source); else void store(source); }}>
                            {recordsSignatures && <small className="ga-sub">TTD {open.map((a) => `${a.label} (${a.name})`).join(' dan ')} dicatat dari form ini.</small>}
                            {warning && <small className="ga-sub" role="status">{warning}</small>}
                        </FormPicker>
                        {asksAccess && <AccessDataFields formType={formType} value={access} onChange={setAccess} required givenPassword={previousAccess?.password} mayKeepPassword={Boolean((issue || repair) && view.eform?.hasCredentials)} />}
                        <div className="req-dialog__field">
                            <span>Akses berakhir</span>
                            <IsoDatePicker ariaLabel="Akses berakhir" value={ends} min={endRules.min} max={endRules.max} placeholder={endRules.open ? 'Tanpa tanggal akhir' : undefined} disabled={busy} onChange={setEnds} />
                            {endRules.open && ends && <button type="button" className="req-link" onClick={() => setEnds('')}>Tanpa tanggal akhir</button>}
                        </div>
                        {paperEnd && (
                            <div className="req-dialog__field">
                                <span>Tanggal berakhir yang tertulis di form</span>
                                <IsoDatePicker ariaLabel="Tanggal berakhir yang tertulis di form" disabled={busy || paperEnd.none} value={paperEnd.none ? '' : paperEnd.date} onChange={(date) => readPaperEnd({ date, none: false })} />
                                <label className="access-check"><input type="checkbox" checked={paperEnd.none} onChange={(e) => readPaperEnd({ date: '', none: e.target.checked })} />Form tidak punya tanggal berakhir</label>
                            </div>
                        )}
                        <div className="req-dialog__field">
                            <span>Tanda tangan ICT</span>
                            {saved.hasSignature && !signAgain ? (
                                <div className="ga-sig"><img src={saved.previewUrl ?? ''} alt="Tanda tangan tersimpan" /><b>{signerName}</b><button type="button" className="req-btn req-btn--sm" onClick={() => setSignAgain(true)}>Ganti</button></div>
                            ) : !saved.loading && <SignaturePicker signerName={signerName} submitActionLabel={title} onChange={setSignature} />}
                        </div>
                        {repair ? (
                            <label className="req-dialog__field"><span>Alasan perbaikan</span><textarea aria-label="Alasan perbaikan" rows={2} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                        ) : note === null
                            ? <button type="button" className="req-link ga-add" onClick={() => setNote('')}><Plus aria-hidden="true" />Catatan untuk pemohon</button>
                            : <label className="req-dialog__field"><span>Catatan untuk pemohon</span><textarea aria-label="Catatan untuk pemohon" rows={2} maxLength={NOTE_MAX} autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></label>}
                    </fieldset>
                    <PreviewPane shown={shown} loading={state.status === 'loading' || (Boolean(chosen) && !reading && !unreadable)} message={message}
                        failed={unreadable || (state.status === 'error' && !state.message)} onRetry={unreadable ? readAgain : retry} twoPages={twoPages} onLayout={system ? undefined : setTwoPages} />
                </div>
                <div className="req-dialog__foot ga-foot">
                    {error ? <p role="alert" className="req-dialog__error">{error}</p> : <p className="ga-why" role="status">{missing ?? (repair ? 'Pemohon diberi tahu. Status tiket tetap.' : 'Pemohon diberi tahu dan tiket menjadi Resolved.')}</p>}
                    <button type="button" className="req-btn" onClick={onClose} disabled={busy}>Batal</button>
                    <button type="button" className="req-btn req-btn--primary req-btn--green" disabled={Boolean(missing) || busy || state.status !== 'ready'} onClick={() => void submit()}>
                        {busy ? <><Loader2 className="sfr-spin" aria-hidden="true" />Menyimpan</> : <><Check aria-hidden="true" />{repair ? `Simpan v${next}` : title}</>}
                    </button>
                </div>
            </div>
        </TicketActionDialog>
    );
}

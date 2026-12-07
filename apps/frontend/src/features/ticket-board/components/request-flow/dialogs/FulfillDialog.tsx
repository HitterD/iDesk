import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { FlowDialog } from './FlowDialog';

export type FulfillMode = 'CREDENTIALS' | 'NO_CREDENTIALS';
export interface FulfillForm { mode: FulfillMode; username: string; password: string; note: string }

const NOTE_MIN = 3;
/** Access IT activates in place, with no username and password to hand over. */
const NO_CREDENTIAL_KINDS = ['SYNOLOGY_NAS', 'WEBSITE'];

export function fulfillReady(form: FulfillForm, withoutRequester = false): boolean {
    const noteOk = form.note.trim().length >= NOTE_MIN;
    return form.mode === 'CREDENTIALS'
        ? form.username.trim() !== '' && form.password !== '' && (!withoutRequester || noteOk)
        : noteOk;
}

interface FulfillDialogProps {
    open: boolean;
    complete?: boolean;
    withoutRequester?: boolean;
    onClose: () => void;
    signerName: string;
    formType: string;
    endDate?: string | null;
    approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
    onSubmit: (payload: Record<string, unknown>) => Promise<unknown>;
}

/** IT gives the access: with credentials (stored encrypted) or without (a note says what was done), plus optional access expiry. */
export function FulfillDialog({
    open,
    onClose,
    signerName,
    formType,
    complete,
    withoutRequester,
    endDate,
    approvalMode,
    onSubmit,
}: FulfillDialogProps) {
    const paperMode = approvalMode === 'PAPER_UPLOAD';
    const [form, setForm] = useState<FulfillForm>({ mode: NO_CREDENTIAL_KINDS.includes(formType) ? 'NO_CREDENTIALS' : 'CREDENTIALS', username: '', password: '', note: '' });
    const [server, setServer] = useState('');
    const [accessExpiresAt, setAccessExpiresAt] = useState(() => (endDate ? endDate.slice(0, 10) : ''));
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const withCredentials = form.mode === 'CREDENTIALS';
    const set = (change: Partial<FulfillForm>) => setForm((current) => ({ ...current, ...change }));
    const signatureReady = paperMode || Boolean(withoutRequester) || Boolean(signature && (signature.useSavedSignature || signature.signatureData));
    const approverLabel = formType === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';

    const send = () => {
        const payload: Record<string, unknown> = {
            mode: form.mode,
            ...(!paperMode || withoutRequester ? toSignaturePayload(signature) : {}),
            ...(accessExpiresAt ? { accessExpiresAt } : {}),
            ...(withoutRequester ? { withoutRequester: true } : {}),
        };
        if (withCredentials) {
            payload.username = form.username.trim();
            payload.password = form.password;
            if (server.trim()) payload.server = server.trim();
        }
        if (form.note.trim()) payload.note = form.note.trim();
        return onSubmit(payload);
    };

    const title = withoutRequester
        ? 'Selesaikan tanpa respons pemohon'
        : paperMode ? 'Form valid: berikan akses' : complete ? 'Resolved · Tahap akhir' : 'Berikan akses';
    const intro = withoutRequester
        ? 'Pemohon belum mengunggah form ber-TTD. Isi akses dan keterangan penyelesaian. Tanda tangan bersifat opsional.'
        : paperMode
            ? 'Isi data akses. Permintaan selesai setelah disimpan.'
            : 'Aktifkan akses di sistem terlebih dahulu, lalu catat di sini.';
    const submitLabel = withoutRequester
        ? 'Selesaikan tanpa respons'
        : paperMode ? 'Form valid & berikan akses' : 'Berikan akses';

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={title}
            intro={intro}
            submitLabel={submitLabel}
            canSubmit={fulfillReady(form, Boolean(withoutRequester)) && signatureReady}
            onSubmit={send}
        >
            {withoutRequester && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><ShieldCheck size={16} aria-hidden="true" /></span>
                    <div>
                        <b>Menunggu konfirmasi pemohon</b>
                        <p>Pengingat upload form ber-TTD dihentikan. Setelah disimpan, permintaan masuk ke tahap konfirmasi pemohon (tertutup otomatis 1 hari kerja).</p>
                    </div>
                </div>
            )}
            {paperMode && !withoutRequester && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><ShieldCheck size={16} aria-hidden="true" /></span>
                    <div>
                        <b>Form ber-TTD sudah diperiksa</b>
                        <p>Tanda tangan {approverLabel} terbaca. Isian akses di bawah dikirim ke pemohon.</p>
                    </div>
                </div>
            )}
            {!paperMode && !withoutRequester && complete && <p className="req-warn">Permintaan langsung selesai. Konfirmasi pemohon dilewati dan dicatat di riwayat.</p>}
            <div role="radiogroup" aria-label="Cara memberi akses" className="req-dialog__seg">
                {([['CREDENTIALS', 'Dengan kredensial'], ['NO_CREDENTIALS', 'Tanpa kredensial']] as const).map(([mode, text]) => (
                    <button key={mode} type="button" role="radio" aria-checked={form.mode === mode} className={form.mode === mode ? 'is-on' : ''} onClick={() => set({ mode })}>{text}</button>
                ))}
            </div>
            {withCredentials && (
                <>
                    <label className="req-dialog__field"><span>Username</span><input aria-label="Username" autoComplete="off" value={form.username} onChange={(e) => set({ username: e.target.value })} /></label>
                    <label className="req-dialog__field"><span>Password</span><input aria-label="Password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => set({ password: e.target.value })} /></label>
                    {formType !== 'EMAIL' && (
                        <label className="req-dialog__field"><span>Server (opsional)</span><input aria-label="Server" value={server} onChange={(e) => setServer(e.target.value)} /></label>
                    )}
                </>
            )}
            <label className="req-dialog__field">
                <span>
                    {withoutRequester
                        ? `Keterangan penyelesaian * (minimal ${NOTE_MIN} karakter)`
                        : withCredentials ? 'Catatan untuk pemohon (opsional)' : `Catatan: apa yang sudah dilakukan (minimal ${NOTE_MIN} karakter)`}
                </span>
                <textarea aria-label="Catatan" value={form.note} onChange={(e) => set({ note: e.target.value })} />
            </label>
            <label className="req-dialog__field">
                <span>Akses berakhir pada</span>
                <input type="date" aria-label="Akses berakhir pada" value={accessExpiresAt} onChange={(e) => setAccessExpiresAt(e.target.value)} />
                <small className="sp-hint">
                    {endDate ? `Terisi dari periode pengajuan (${endDate.slice(0, 10)}). ` : ''}Bisa diubah. Dipakai untuk pengingat kedaluwarsa.
                </small>
            </label>
            {(!paperMode || withoutRequester) && (
                <>
                    {withoutRequester && <p className="req-dialog__hint">Tanda tangan ICT (opsional)</p>}
                    <SignaturePicker signerName={signerName} submitActionLabel={submitLabel} onChange={setSignature} />
                </>
            )}
        </FlowDialog>
    );
}

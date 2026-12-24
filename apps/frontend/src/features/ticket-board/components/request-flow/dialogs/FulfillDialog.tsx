import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { AccessDataFields } from './AccessDataFields';
import { accessMissing, accessPayload, emptyAccessData, NOTE_MIN, type AccessData } from './accessData';
import { FlowDialog } from './FlowDialog';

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
    const [access, setAccess] = useState<AccessData>(() => emptyAccessData(formType));
    const [note, setNote] = useState('');
    const [accessExpiresAt, setAccessExpiresAt] = useState(() => (endDate ? endDate.slice(0, 10) : ''));
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const withCredentials = access.mode === 'CREDENTIALS';
    const missing = accessMissing(formType, access, note, accessExpiresAt);
    const signatureReady = paperMode || Boolean(signature && (signature.useSavedSignature || signature.signatureData));
    const approverLabel = formType === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';

    if (withoutRequester) {
        const reason = note.trim();
        return (
            <FlowDialog open={open} onClose={onClose} title="Ditutup tanpa pemberian akses"
                intro="Bukti form ber-TTD belum diterima. Permintaan ditutup secara administratif tanpa akses, kredensial, atau konfirmasi pemohon."
                submitLabel="Tutup tanpa pemberian akses" canSubmit={reason.length >= NOTE_MIN}
                onSubmit={() => onSubmit({ mode: 'NO_CREDENTIALS', withoutRequester: true, note: reason })}>
                <label className="req-dialog__field">
                    <span>Alasan penutupan * (minimal {NOTE_MIN} karakter)</span>
                    <textarea aria-label="Alasan penutupan" value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
            </FlowDialog>
        );
    }

    const send = () => {
        const payload: Record<string, unknown> = {
            ...accessPayload(access),
            ...(!paperMode ? toSignaturePayload(signature) : {}),
            ...(accessExpiresAt ? { accessExpiresAt } : {}),
        };
        if (note.trim()) payload.note = note.trim();
        return onSubmit(payload);
    };

    const title = paperMode ? 'Form valid: berikan akses' : complete ? 'Resolved · Tahap akhir' : 'Berikan akses';
    const intro = paperMode
        ? 'Isi data akses. Permintaan selesai setelah disimpan.'
        : 'Aktifkan akses di sistem terlebih dahulu, lalu catat di sini.';
    const submitLabel = paperMode ? 'Form valid & berikan akses' : 'Berikan akses';

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={title}
            intro={intro}
            submitLabel={submitLabel}
            canSubmit={!missing && signatureReady}
            missing={missing ?? (signatureReady ? null : 'Isi tanda tangan')}
            onSubmit={send}
        >
            {paperMode && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><ShieldCheck size={16} aria-hidden="true" /></span>
                    <div>
                        <b>Form ber-TTD sudah diperiksa</b>
                        <p>Tanda tangan {approverLabel} terbaca. Isian akses di bawah dikirim ke pemohon.</p>
                    </div>
                </div>
            )}
            {!paperMode && complete && <p className="req-warn">Permintaan langsung selesai. Konfirmasi pemohon dilewati dan dicatat di riwayat.</p>}
            <AccessDataFields formType={formType} value={access} onChange={setAccess} />
            <label className="req-dialog__field">
                <span>{withCredentials ? 'Catatan untuk pemohon (opsional)' : `Catatan: apa yang sudah dilakukan (minimal ${NOTE_MIN} karakter)`}</span>
                <textarea aria-label="Catatan" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <label className="req-dialog__field">
                <span>Akses berakhir pada</span>
                <input type="date" aria-label="Akses berakhir pada" value={accessExpiresAt} onChange={(e) => setAccessExpiresAt(e.target.value)} />
                <small className="sp-hint">
                    {endDate ? `Terisi dari periode pengajuan (${endDate.slice(0, 10)}). ` : ''}Bisa diubah. Dipakai untuk pengingat kedaluwarsa.
                </small>
            </label>
            {!paperMode && <SignaturePicker signerName={signerName} submitActionLabel={submitLabel} onChange={setSignature} />}
        </FlowDialog>
    );
}

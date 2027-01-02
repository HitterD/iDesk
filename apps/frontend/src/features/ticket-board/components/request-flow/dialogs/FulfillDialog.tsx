import { useState } from 'react';
import { CircleAlert, ShieldCheck } from 'lucide-react';
import type { RequestFlowView } from '../flowTypes';
import { IsoDatePicker } from '@/components/ui/IsoDatePicker';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { AccessDataFields } from './AccessDataFields';
import { accessEndRules, accessMissing, accessPayload, emptyAccessData, NOTE_MIN, type AccessData } from './accessData';
import { FlowDialog } from './FlowDialog';

interface FulfillDialogProps {
    open: boolean;
    complete?: boolean;
    withoutRequester?: boolean;
    onClose: () => void;
    signerName: string;
    formType: string;
    /** The requested period: its start limits the end date, its end prefills it. */
    startDate?: string;
    endDate?: string | null;
    approvalMode?: 'PAPER_UPLOAD' | 'IN_APP';
    /** Set when the requester reported the given access does not work: ICT corrects it here. */
    issue?: RequestFlowView['accessIssue'];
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
    startDate,
    endDate,
    approvalMode,
    issue,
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
    const endRules = accessEndRules(formType, startDate);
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

    const title = issue ? 'Perbaiki akses' : paperMode ? 'Form valid: berikan akses' : complete ? 'Resolved · Tahap akhir' : 'Berikan akses';
    const intro = issue ? 'Pemohon diberi tahu dan tiket menjadi Resolved.' : paperMode
        ? 'Isi data akses. Tiket menjadi Resolved setelah disimpan.'
        : 'Aktifkan akses di sistem terlebih dahulu, lalu catat di sini.';
    const submitLabel = issue ? 'Perbaiki akses' : paperMode ? 'Form valid & berikan akses' : 'Berikan akses';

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
            {issue && (
                <div className="req-warn" role="note">
                    <CircleAlert className="req-warn__lead" aria-hidden="true" />
                    <div>{issue.byName ? `${issue.byName}: ` : ''}{issue.note}</div>
                </div>
            )}
            {paperMode && !issue && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><ShieldCheck size={16} aria-hidden="true" /></span>
                    <div>
                        <b>Form ber-TTD sudah diperiksa</b>
                        <p>Tanda tangan {approverLabel} terbaca. Isian akses di bawah dikirim ke pemohon.</p>
                    </div>
                </div>
            )}
            {!paperMode && complete && !issue && <p className="req-warn">Permintaan langsung selesai. Konfirmasi pemohon dilewati dan dicatat di riwayat.</p>}
            <AccessDataFields formType={formType} value={access} onChange={setAccess} />
            <label className="req-dialog__field">
                <span>{withCredentials ? 'Catatan untuk pemohon (tidak wajib)' : `Catatan: apa yang sudah dilakukan (minimal ${NOTE_MIN} karakter)`}</span>
                <textarea aria-label="Catatan" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="req-dialog__field">
                <span>Akses berakhir pada</span>
                <IsoDatePicker ariaLabel="Akses berakhir pada" value={accessExpiresAt} min={endRules.min} max={endRules.max} placeholder={endRules.open && !endDate ? 'Tanpa tanggal akhir' : undefined} onChange={setAccessExpiresAt} />
                {/* With a requested end, leaving the date out keeps that one: there is nothing to clear to. */}
                {endRules.open && !endDate && accessExpiresAt && <button type="button" className="req-link" onClick={() => setAccessExpiresAt('')}>Tanpa tanggal akhir</button>}
                <small className="sp-hint">
                    {endDate ? `Terisi dari periode pengajuan (${endDate.slice(0, 10).split('-').reverse().join('/')}). ` : ''}Bisa diubah. Dipakai untuk pengingat kedaluwarsa.
                </small>
            </div>
            {!paperMode && <SignaturePicker signerName={signerName} submitActionLabel={submitLabel} onChange={setSignature} />}
        </FlowDialog>
    );
}

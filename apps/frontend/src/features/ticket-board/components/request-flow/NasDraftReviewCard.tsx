import { useState } from 'react';
import { Check, HardDrive, Hourglass, Loader2, Pencil, PenLine } from 'lucide-react';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { canSubmitDraft, type RequestFlowView } from './flowTypes';

interface NasSelectionRow {
    nasId?: string;
    nasName?: string;
    folderPath?: string;
    accessLevel?: string;
}

interface NasDraftReviewCardProps {
    view: RequestFlowView;
    requesterName: string;
    onSubmit: (payload: Record<string, unknown>) => Promise<unknown>;
    onEdit?: () => void;
}

const dateFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
const formatDay = (iso: string): string => {
    const parsed = new Date(`${iso}T00:00:00+07:00`);
    return Number.isNaN(parsed.getTime()) ? iso : dateFmt.format(parsed);
};
const safeUploadUrl = (url: string): boolean => url.startsWith('/uploads/') && !url.includes('..');

function accountLabel(fields: Record<string, string>): string {
    if (fields.synologyAccountStatus === 'EXISTING_ACCOUNT') {
        return fields.synologyAccountName?.trim() ? 'Akun existing' : 'Akun existing (nama belum diisi)';
    }
    return 'Akun baru';
}

function rightsLabel(level?: string): string {
    return level === 'READ_WRITE' ? 'Baca & tulis' : 'Baca saja';
}

/**
 * Handover card for a delegated Synology NAS draft (`EFormStatus.DRAFT`).
 * - Requester checks details, accepts terms, signs (draw / upload / saved), and submits.
 * - ICT and creator observer see a read-only waiting banner with NO signing controls.
 */
export function NasDraftReviewCard({ view, requesterName, onSubmit, onEdit }: NasDraftReviewCardProps) {
    const isRequester = canSubmitDraft(view);
    const eform = view.eform;
    // Tied to the version that was read: an edit meanwhile takes the tick back.
    const [acceptedVersion, setAcceptedVersion] = useState<number | null>(null);
    const termsAccepted = acceptedVersion === view.documentVersion;
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    if (!eform) return null;
    const fields = eform.fields ?? {};
    const answers = eform.answers;
    const servers = answers?.selectedNasServers ?? [];
    const folders = (Array.isArray(answers?.nasSelections) ? answers.nasSelections : []) as NasSelectionRow[];
    const screenshots = (answers?.screenshots ?? []).filter(safeUploadUrl);
    const creatorName = view.createdBy?.fullName?.trim();
    const canSubmit = isRequester && termsAccepted && Boolean(signature?.useSavedSignature || signature?.signatureData) && !busy;

    const handleSubmit = async () => {
        if (!canSubmit) return;
        setError('');
        setBusy(true);
        try {
            await onSubmit({ termsAccepted: true, documentVersion: view.documentVersion, ...toSignaturePayload(signature) });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengirim pengajuan Synology NAS. Coba lagi.');
        } finally {
            setBusy(false);
        }
    };

    const summary = (
        <dl className="nas-draft__kv">
            <div><dt>Jenis akun</dt><dd>{accountLabel(fields)}</dd></div>
            {fields.synologyAccountStatus === 'EXISTING_ACCOUNT' && fields.synologyAccountName && (
                <div><dt>Nama akun</dt><dd><code>{fields.synologyAccountName}</code></dd></div>
            )}
            <div><dt>Server NAS</dt><dd>{servers.length > 0 ? servers.join(', ') : '-'}</dd></div>
            <div><dt>Periode</dt><dd>{eform.startDate ? formatDay(eform.startDate) : '-'} s/d {eform.endDate ? formatDay(eform.endDate) : 'Permanen'}</dd></div>
            {(answers?.department || answers?.division || answers?.jobTitle) && (
                <div className="nas-draft__full">
                    <dt>Identitas pemohon</dt>
                    <dd>{[answers.jobTitle, answers.department, answers.division].filter(Boolean).join(' · ')}</dd>
                </div>
            )}
            <div className="nas-draft__full">
                <dt>Keperluan</dt>
                <dd>{fields.alasan || '-'}</dd>
            </div>
            <div className="nas-draft__full">
                <dt>Folder diminta</dt>
                <dd>
                    {folders.length > 0 ? (
                        <ul className="nas-draft__folders">
                            {folders.map((folder, index) => (
                                <li key={`${folder.nasId ?? folder.nasName ?? 'nas'}-${folder.folderPath ?? index}`}>
                                    <span className="req-chip">{folder.nasName || folder.nasId || 'NAS'}</span>
                                    <code>{folder.folderPath || '-'}</code>
                                    <span className="nas-draft__rights">{rightsLabel(folder.accessLevel)}</span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <span>{screenshots.length > 0 ? 'Lihat lampiran screenshot' : '-'}</span>
                    )}
                </dd>
            </div>
            {screenshots.length > 0 && (
                <div className="nas-draft__full">
                    <dt>Lampiran screenshot</dt>
                    <dd className="nas-draft__shots">
                        {screenshots.map((url, idx) => (
                            <a key={url} href={url} target="_blank" rel="noreferrer">Screenshot {idx + 1}</a>
                        ))}
                    </dd>
                </div>
            )}
        </dl>
    );

    if (!isRequester) {
        return (
            <section className="nas-draft nas-draft--waiting" role="region" aria-label="Status draf Synology NAS">
                <div className="nas-draft__head">
                    <span className="nas-draft__ic nas-draft__ic--wait"><Hourglass aria-hidden="true" /></span>
                    <div className="nas-draft__ht">
                        <h4>Menunggu pemohon memeriksa, TTD, dan mengirim</h4>
                        <p>
                            {creatorName ? `Draf disiapkan oleh ${creatorName} untuk ${requesterName}. ` : `Draf disiapkan untuk ${requesterName}. `}
                            Tidak ada tanda tangan pembuat yang ditempel; pemohon harus memeriksa dan menandatangani sendiri.
                        </p>
                    </div>
                    {onEdit && (
                        <button type="button" className="req-btn req-btn--sm" onClick={onEdit}>
                            <Pencil aria-hidden="true" />Ubah isian
                        </button>
                    )}
                </div>
                {summary}
            </section>
        );
    }

    return (
        <section className="nas-draft nas-draft--review" role="region" aria-label="Pemeriksaan draf Synology NAS">
            <div className="nas-draft__head">
                <span className="nas-draft__ic"><HardDrive aria-hidden="true" /></span>
                <div className="nas-draft__ht">
                    <div className="nas-draft__title-row">
                        <h4>Periksa draf Synology NAS</h4>
                        <span className="nas-draft__badge">Giliran Anda</span>
                    </div>
                    <p>
                        {creatorName ? `Disiapkan oleh ${creatorName} untuk ${requesterName}. ` : `Disiapkan untuk ${requesterName}. `}
                        Periksa semua detail di bawah — pengajuan langsung ke ICT setelah Anda tanda tangani dan kirim (tanpa tanda tangan atasan/GM).
                    </p>
                </div>
                {onEdit && (
                    <button type="button" className="req-btn req-btn--sm" onClick={onEdit}>
                        <Pencil aria-hidden="true" />Ubah isian
                    </button>
                )}
            </div>

            {summary}

            <div className="nas-draft__sign">
                <label className="nas-draft__terms">
                    <input
                        type="checkbox"
                        checked={termsAccepted}
                        onChange={(event) => { setError(''); setAcceptedVersion(event.target.checked ? view.documentVersion : null); }}
                    />
                    <span>Saya telah memeriksa isian di atas dan menyetujui syarat penggunaan Synology NAS (hanya untuk keperluan kerja dan dapat diaudit).</span>
                </label>

                <div className="nas-draft__sigbox">
                    <div className="nas-draft__sighead">
                        <PenLine aria-hidden="true" />
                        <b>Tanda tangan pemohon</b>
                    </div>
                    <SignaturePicker
                        signerName={requesterName}
                        submitActionLabel="Tanda tangani & kirim"
                        onChange={(next) => { setError(''); setSignature(next); }}
                    />
                </div>

                {error && <p className="req-dialog__error nas-draft__err" role="alert">{error}</p>}

                <div className="nas-draft__foot">
                    <span className="nas-draft__hint">
                        {!termsAccepted
                            ? 'Centang persetujuan syarat terlebih dahulu.'
                            : !(signature?.useSavedSignature || signature?.signatureData)
                                ? 'Tambahkan atau pilih tanda tangan Anda.'
                                : <><Check aria-hidden="true" />Siap dikirim ke tim ICT</>}
                    </span>
                    <button
                        type="button"
                        className="req-btn req-btn--primary req-btn--efb nas-draft__submit"
                        disabled={!canSubmit}
                        onClick={() => void handleSubmit()}
                    >
                        {busy && <Loader2 className="req-spin" aria-hidden="true" />}
                        {busy ? 'Mengirim…' : 'Tanda tangani & kirim'}
                    </button>
                </div>
            </div>
        </section>
    );
}

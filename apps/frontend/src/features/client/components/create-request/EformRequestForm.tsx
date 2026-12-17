import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import './eform-create.css';
import { ApproverPicker } from './ApproverPicker';
import { SignaturePicker } from '@/components/ui/SignaturePicker';
import { notifySavedSignatureChanged } from '@/features/settings/api/signature.api';
import { useSavedSignature } from '@/features/settings/hooks/useSavedSignature';
import { PeriodPicker } from './PeriodPicker';
import { TermsGate } from './TermsGate';
import { EformTypeFields } from './EformTypeFields';
import { EformIdentityFields } from './EformIdentityFields';
import { EformPdfPreviewCard } from './EformPdfPreviewCard';
import { EformSignedUploadBox } from './EformSignedUploadBox';
import { RequestGuidePanel } from './RequestGuidePanel';
import { draftKey, hasRequestDraft, useRequestDraft } from './useRequestDraft';
import { approverSlotLabels, efMissing, emptyApprover, emptyEform, isLegacyEform, needsApprovers, toEformPayload, toPreviewPdfPayload, type EformForm, type EformKind } from './eformRules';

export const EFORM_KINDS: Array<{ group: string; kinds: Array<{ kind: EformKind; label: string }> }> = [
    { group: 'Konektivitas & perangkat', kinds: [{ kind: 'VPN', label: 'VPN' }, { kind: 'WEBSITE', label: 'Website' }, { kind: 'NETWORK', label: 'Network' }, { kind: 'FLASHDISK', label: 'Flashdisk' }] },
    { group: 'Akun & penyimpanan', kinds: [{ kind: 'EMAIL', label: 'Email' }, { kind: 'SYNOLOGY_NAS', label: 'Synology NAS' }] },
];
const LABEL: Record<EformKind, string> = { VPN: 'VPN', WEBSITE: 'Website', NETWORK: 'Network', FLASHDISK: 'Flashdisk', EMAIL: 'Email', SYNOLOGY_NAS: 'Synology NAS' };
const REASONS: Partial<Record<EformKind, string[]>> = {
    VPN: ['Bekerja dari rumah', 'Dinas luar kota', 'Akses sistem kantor dari luar'],
    WEBSITE: ['Riset pekerjaan', 'Akses portal pemasok'],
    FLASHDISK: ['Pindah data laporan', 'Backup data kerja'],
};

import { renewalPrefill, type RenewSource } from './eformPrefill';

interface EformRequestFormProps {
    userId: string;
    userName: string;
    userDepartment: string;
    userJobTitle?: string;
    /** Today as YYYY-MM-DD (WIB): the default start. */
    today: string;
    /** Set when renewing an access: the form starts from the old one, the new period starts where the old one ends. */
    renew?: RenewSource;
    edit?: { initial: EformForm; ticketId: string };
    onSubmit: (payload: Record<string, unknown>, files?: File[]) => Promise<unknown>;
    onCancel: () => void;
}

/** The E-Form request form: simple wet-signature flow by default (except Synology NAS), with optional legacy app-approval toggle. */
export function EformRequestForm({ userId, userName, userDepartment, userJobTitle = '', today, renew, edit, onSubmit, onCancel }: EformRequestFormProps) {
    const initial = renew ? renewalPrefill(renew, today, userDepartment) : { ...emptyEform('VPN', today), dept: userDepartment, jobTitle: userJobTitle };
    const formDraftKey = edit ? `idesk:req-edit:${userId}:${edit.ticketId}` : draftKey(userId, renew ? `eform-renew-${renew.ticketId}` : 'eform');
    // Read before useRequestDraft's first render: a restored draft means a kind was already picked, whichever kind it is.
    const [restored] = useState(() => hasRequestDraft(formDraftKey));
    const [form, setForm, clearDraft] = useRequestDraft<EformForm>(formDraftKey, edit?.initial ?? initial);
    // A new request starts with no kind picked (VPN is only the data default), so the guide waits for the first click.
    const [kindChosen, setKindChosen] = useState(Boolean(edit || renew) || restored);
    const [signedFiles, setSignedFiles] = useState<File[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const savedSig = useSavedSignature();
    useEffect(() => {
        // The profile loads after the form opens: fill what is still empty, never what the user typed.
        if (!edit && ((userDepartment && !form.dept) || (userJobTitle && !form.jobTitle))) {
            setForm({ ...form, dept: form.dept || userDepartment, jobTitle: form.jobTitle || userJobTitle });
        }
    }, [edit, userDepartment, userJobTitle]);
    const patch = (change: Partial<EformForm>) => { setError(''); setForm({ ...form, ...change }); };
    const isLegacyFlow = edit ? false : isLegacyEform(form);

    const chooseKind = (kind: EformKind) => {
        setSignedFiles([]);
        patch({ ...emptyEform(kind, form.from), dept: form.dept, division: form.division, jobTitle: form.jobTitle, reason: form.reason, terms: false, signature: form.signature, managerId: form.managerId, manager: form.manager, gm: form.gm });
    };
    // The button stays locked while anything is missing; the reason is printed next to it.
    const blocker = efMissing(form, Boolean(edit), userName, userId);
    const submit = async () => {
        if (blocker) return;
        setBusy(true);
        try {
            const payload = toEformPayload(form, userName, Boolean(edit));
            await (signedFiles.length > 0 && !isLegacyFlow && !edit ? onSubmit(payload, signedFiles) : onSubmit(payload));
            if (form.signatureSelection?.saveForNext) notifySavedSignatureChanged();
            if (!edit) clearDraft();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengirim permintaan. Coba lagi.');
        } finally {
            setBusy(false);
        }
    };

    const kindButton = ({ kind, label }: { kind: EformKind; label: string }) => (
        <button key={kind} type="button" className={kindChosen && form.kind === kind ? 'is-on' : ''} aria-pressed={kindChosen && form.kind === kind}
            disabled={Boolean(edit)} onClick={() => { setKindChosen(true); if (kind !== form.kind) chooseKind(kind); }}>{label}</button>
    );

    return (
        <div className="req-form">
            {renew && <div className="req-banner">Mode perpanjangan — isian disalin dari akses sebelumnya. Periksa tanggal lalu kirim.</div>}

            <section className="req-fsec"><h3><span>1</span>Akses apa yang dibutuhkan?</h3>
                {edit || renew ? EFORM_KINDS.map(({ group, kinds }) => (
                    <div key={group}><small>{group}</small><div className="req-kindgrid">{kinds.map(kindButton)}</div></div>
                )) : (
                    <div className="req-kindgrid req-kindgrid--create" role="group" aria-label="Jenis akses">
                        {EFORM_KINDS.flatMap(({ kinds }) => kinds.map(kindButton))}
                    </div>
                )}
                {!edit && (kindChosen
                    ? <RequestGuidePanel kind={form.kind} userId={userId} />
                    : <p className="gd-wait"><Info aria-hidden="true" />Pilih jenis akses untuk melihat alur dan ketentuannya.</p>)}
            </section>

            <section className="req-fsec"><h3><span>2</span>Detail akses {LABEL[form.kind]}</h3>
                <EformTypeFields form={form} patch={patch} />
            </section>

            <section className="req-fsec"><h3><span>3</span>Berapa lama?</h3>
                <small>{['VPN', 'NETWORK', 'FLASHDISK'].includes(form.kind) ? 'Maksimal 12 bulan. Bisa diperpanjang nanti.' : 'Boleh permanen.'}</small>
                <PeriodPicker kind={form.kind} from={form.from} to={form.to} onChange={({ from, to }) => patch({ from, to })} />
            </section>

            <section className="req-fsec"><h3><span>4</span>Untuk keperluan apa?</h3>
                <div className="req-period__chips">
                    {(REASONS[form.kind] ?? []).map((reason) => <button key={reason} type="button" onClick={() => patch({ reason })}>{reason}</button>)}
                </div>
                <textarea aria-label="Keperluan" placeholder="Jelaskan singkat" value={form.reason} onChange={(event) => patch({ reason: event.target.value })} />
                <div className="req-period__dates">
                    <EformIdentityFields dept={form.dept} division={form.division} jobTitle={form.jobTitle} onChange={patch} hint={!edit} />
                </div>
            </section>

            {!edit && needsApprovers(form.kind) && (
                <section className="req-fsec"><h3><span>5</span>Persetujuan Tanda Tangan</h3>
                    <small>Pilih dua penandatangan form. Jabatan terisi otomatis dan bisa diubah bila berbeda; bila nama tidak ada di daftar, isi manual.</small>
                    <div className="apk-grid">
                        <ApproverPicker label={approverSlotLabels(form.kind)[0]} value={form.manager ?? emptyApprover()} onChange={(manager) => patch({ manager })} />
                        <ApproverPicker label={approverSlotLabels(form.kind)[1]} value={form.gm ?? emptyApprover()} onChange={(gm) => patch({ gm })} />
                    </div>
                </section>
            )}

            {!edit && <section className="req-fsec"><h3><span>{needsApprovers(form.kind) ? 6 : 5}</span>Syarat & tanda tangan</h3>
                <TermsGate kindLabel={LABEL[form.kind]} accepted={form.terms} onAccept={(terms) => patch({ terms })} />

                {form.kind !== 'SYNOLOGY_NAS' && (
                    <div className="old-flow">
                        <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(form.useAppApproval)}
                            aria-label="Minta persetujuan lewat aplikasi (alur lama)"
                            className={`old-flow__sw${form.useAppApproval ? ' on' : ''}`}
                            onClick={() => patch({ useAppApproval: !form.useAppApproval })}
                        >
                            <i />
                        </button>
                        <div>
                            <b>Minta persetujuan lewat aplikasi (alur lama)</b>
                            <small>Atasan dan GM menandatangani di iDesk, tanpa cetak form. Untuk kebutuhan khusus; default mati.</small>
                        </div>
                    </div>
                )}

                {isLegacyFlow ? (
                    <div className={form.kind !== 'SYNOLOGY_NAS' ? 'old-flow__body' : undefined} style={form.kind === 'SYNOLOGY_NAS' ? { marginTop: 10 } : undefined}>
                        {form.kind !== 'SYNOLOGY_NAS' && (
                            <p className="sp-hint">
                                Alur lama: {form.kind === 'VPN' ? 'atasan lalu GM' : 'atasan'} menandatangani di aplikasi. TTD pemohon wajib.
                            </p>
                        )}
                        <SignaturePicker
                            signerName={userName}
                            submitActionLabel="Kirim permintaan"
                            onChange={(sel) => patch({ signatureSelection: sel, signature: sel?.signatureData ?? null })}
                        />
                    </div>
                ) : (
                    <div className="opt-sig">
                        <span className="opt-tag">OPSIONAL</span>
                        <b>Tanda tangan saya di form</b>
                        <small>TTD pemohon boleh dibubuhkan di form kertas bersama atasan. Tidak wajib diisi di sini.</small>
                        <label className="opt-sig__c">
                            <input
                                type="checkbox"
                                checked={Boolean(form.useSavedSignatureOpt)}
                                disabled={!savedSig.loading && !savedSig.hasSignature}
                                onChange={(e) => patch({ useSavedSignatureOpt: e.target.checked })}
                            />
                            <span>Tempelkan TTD tersimpan saya di kolom Pemohon</span>
                        </label>
                        {!savedSig.loading && !savedSig.hasSignature && (
                            <small>Belum ada TTD tersimpan di Pengaturan — Anda tetap dapat menandatangani di form kertas.</small>
                        )}
                        {form.useSavedSignatureOpt && savedSig.previewUrl && (
                            <img src={savedSig.previewUrl} alt="Pratinjau TTD tersimpan" className="opt-sig__preview" />
                        )}
                    </div>
                )}
            </section>}

            {!edit && !isLegacyFlow && (
                <>
                    <section className="req-fsec">
                        <h3><span>7</span>Form terisi (pratinjau)</h3>
                        <EformPdfPreviewCard kind={form.kind} payload={toPreviewPdfPayload(form)} />
                    </section>
                    <section className="req-fsec">
                        <h3><span>8</span>Form ber-TTD (boleh menyusul)</h3>
                        <EformSignedUploadBox files={signedFiles} onChange={(next) => { setError(''); setSignedFiles(next); }} />
                    </section>
                </>
            )}

            {isLegacyFlow && (
                <p className="req-note">IT meninjau lalu menentukan perlu tanda tangan atasan / GM atau tidak. Dokumen dibuat otomatis dari isian ini.</p>
            )}
            {error && <p role="alert" className="req-dialog__error">{error}</p>}
            {blocker && <p role="status" className="req-note req-ffoot__why">Belum bisa dikirim: {blocker}.</p>}
            <div className="req-ffoot">
                <span>{edit ? "Perubahan belum dikirim" : "Isian tersimpan otomatis"}</span>
                <button type="button" className="req-btn" onClick={() => { clearDraft(); onCancel(); }}>Batal</button>
                <button type="button" className="req-btn req-btn--primary req-btn--efb" disabled={busy || Boolean(blocker)} onClick={() => void submit()}>
                    {busy ? 'Menyimpan…' : edit ? 'Simpan perubahan' : (!isLegacyFlow && signedFiles.length === 0 ? 'Kirim tanpa upload (menyusul)' : 'Kirim permintaan')}
                </button>
            </div>
        </div>
    );
}

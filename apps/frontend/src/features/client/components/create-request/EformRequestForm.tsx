import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, Check, Info, Loader2 } from 'lucide-react';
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
import { approverConflict, approverSlotLabels, efFirstMissing, efSectionProblems, emptyApprover, emptyEform, isLegacyEform, needsApprovers, requiredSigners, toEformPayload, toPreviewPdfPayload, withoutSigners, type EformForm, type EformKind, type RequiredSigners, type SignerPolicy } from './eformRules';

const ATTENTION_MS = 1400;
const reducedMotion = (): boolean => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** A numbered section; its number turns into a check once the section is complete. */
function Section({ id, n, title, done, attn, children }: { id: string; n: number; title: string; done?: boolean; attn?: boolean; children: ReactNode }) {
    return (
        <section className={`req-fsec${done ? ' is-done' : ''}${attn ? ' is-attn' : ''}`} data-sec={id} aria-labelledby={`ef-sec-${id}`}>
            <h3 id={`ef-sec-${id}`}><span className={done ? 'is-done' : undefined} aria-hidden="true">{done ? <Check /> : n}</span>{title}{done && <>{' '}<span className="sr-only">(lengkap)</span></>}</h3>
            {children}
        </section>
    );
}

/** The first signer must hold at least this rank; shown as a hint, not checked. */
const FIRST_SIGNER_RULE = 'Minimal Assistant Manager atau Manager';
const SIGNER_HOWTO = 'Jabatan terisi otomatis dan bisa diubah bila berbeda; bila nama tidak ada di daftar, isi manual.';
function signerIntro({ manager, gm }: RequiredSigners): string {
    if (manager && gm) return `Pilih dua penandatangan form. ${SIGNER_HOWTO}`;
    if (gm) return `Cukup pilih GM. Atasan opsional dan boleh dikosongkan. ${SIGNER_HOWTO}`;
    return `Penandatangan opsional. Kosongkan bila tidak perlu, permintaan langsung ke ICT. ${SIGNER_HOWTO}`;
}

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
    /** Which signers this requester has to name, as the server decided. */
    signerPolicy?: SignerPolicy;
    /** Today as YYYY-MM-DD (WIB): the default start. */
    today: string;
    /** Set when renewing an access: the form starts from the old one, the new period starts where the old one ends. */
    renew?: RenewSource;
    edit?: { initial: EformForm; ticketId: string };
    onSubmit: (payload: Record<string, unknown>, files?: File[]) => Promise<unknown>;
    onCancel: () => void;
}

/** The E-Form request form: wet-signature flow for every kind but Synology NAS, which signs in the app. The old app-approval switch is hidden. */
export function EformRequestForm({ userId, userName, userDepartment, userJobTitle = '', signerPolicy = 'STANDARD', today, renew, edit, onSubmit, onCancel }: EformRequestFormProps) {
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
    useEffect(() => {
        // The app-approval switch is hidden: a draft saved while it was on goes back to the paper flow.
        if (!edit && form.useAppApproval) setForm({ ...form, useAppApproval: false });
    }, [edit, form.useAppApproval]);
    const patch = (change: Partial<EformForm>) => { setError(''); setForm({ ...form, ...change }); };
    const isLegacyFlow = edit ? false : isLegacyEform(form);

    const chooseKind = (kind: EformKind) => {
        setSignedFiles([]);
        patch({ ...emptyEform(kind, form.from), dept: form.dept, division: form.division, jobTitle: form.jobTitle, reason: form.reason, terms: false, signature: form.signature, managerId: form.managerId, manager: form.manager, gm: form.gm });
    };
    // The button stays locked while anything is missing; the reason is printed next to it, with a way to jump there.
    const first = efFirstMissing(form, Boolean(edit), userName, userId, signerPolicy);
    const blocker = first?.problem ?? '';
    const problems = new Map(efSectionProblems(form, Boolean(edit), userName, userId, signerPolicy));
    const required = requiredSigners(signerPolicy, form.kind);
    const signerConflict = approverConflict(form, userName, userId);
    /** Nobody signs, so there is no form to print and bring back. */
    const noSigners = !required.manager && !required.gm && withoutSigners(form);
    const sectionDone = {
        kind: kindChosen,
        detail: kindChosen && !problems.get('detail'),
        period: !problems.get('period'),
        reason: !problems.get('reason'),
        approvers: !problems.get('approvers'),
        terms: !problems.get('terms') && !problems.get('signature'),
    };
    const counted = (Object.keys(sectionDone) as Array<keyof typeof sectionDone>).filter((key) => (key !== 'approvers' || needsApprovers(form.kind)) && (!edit || (key !== 'terms' && key !== 'approvers')));
    const doneCount = counted.filter((key) => sectionDone[key]).length;
    const sectionOf = (section: string): string => (section === 'signature' ? 'terms' : section);
    const [attn, setAttn] = useState('');
    const rootRef = useRef<HTMLDivElement>(null);
    const showMissing = () => {
        if (!first) return;
        const id = sectionOf(first.section);
        const el = rootRef.current?.querySelector<HTMLElement>(`[data-sec="${id}"]`);
        el?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
        el?.querySelector<HTMLElement>('input:not([disabled]), textarea, button:not([disabled]), [tabindex="0"]')?.focus({ preventScroll: true });
        setAttn(id);
    };
    useEffect(() => {
        if (!attn) return undefined;
        const timer = window.setTimeout(() => setAttn(''), ATTENTION_MS);
        return () => window.clearTimeout(timer);
    }, [attn]);
    // Each autosave briefly shows a check next to "Isian tersimpan otomatis".
    const [saveTick, setSaveTick] = useState(0);
    const firstSave = useRef(true);
    useEffect(() => {
        if (firstSave.current) { firstSave.current = false; return; }
        setSaveTick((tick) => tick + 1);
    }, [form]);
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
        <div className="req-form req-form--ef" ref={rootRef}>
            {renew && <div className="req-banner">Mode perpanjangan — isian disalin dari akses sebelumnya. Periksa tanggal lalu kirim.</div>}

            <Section id="kind" n={1} title="Akses apa yang dibutuhkan?" done={sectionDone.kind}>
                {edit || renew ? EFORM_KINDS.map(({ group, kinds }) => (
                    <div key={group}><small>{group}</small><div className="req-kindgrid">{kinds.map(kindButton)}</div></div>
                )) : (
                    <div className="req-kindgrid req-kindgrid--create" role="group" aria-label="Jenis akses">
                        {EFORM_KINDS.flatMap(({ kinds }) => kinds.map(kindButton))}
                    </div>
                )}
                {!edit && (kindChosen
                    ? <RequestGuidePanel kind={form.kind} userId={userId} signerPolicy={signerPolicy} />
                    : <p className="gd-wait"><Info aria-hidden="true" />Pilih jenis akses untuk melihat alur dan ketentuannya.</p>)}
            </Section>

            <Section id="detail" n={2} title={`Detail akses ${LABEL[form.kind]}`} done={sectionDone.detail} attn={attn === 'detail'}>
                <EformTypeFields form={form} patch={patch} />
            </Section>

            <Section id="period" n={3} title="Berapa lama?" done={sectionDone.period} attn={attn === 'period'}>
                <small>{['VPN', 'NETWORK', 'FLASHDISK'].includes(form.kind) ? 'Maksimal 12 bulan. Bisa diperpanjang nanti.' : 'Boleh permanen.'}</small>
                <PeriodPicker calendar={Boolean(edit)} kind={form.kind} from={form.from} to={form.to} onChange={({ from, to }) => patch({ from, to })} />
            </Section>

            <Section id="reason" n={4} title="Untuk keperluan apa?" done={sectionDone.reason} attn={attn === 'reason'}>
                <div className="req-period__chips">
                    {(REASONS[form.kind] ?? []).map((reason) => (
                        <button key={reason} type="button" className={form.reason === reason ? 'is-on' : ''} aria-pressed={form.reason === reason} onClick={() => patch({ reason })}>{reason}</button>
                    ))}
                </div>
                <textarea aria-label="Keperluan" placeholder="Jelaskan singkat" value={form.reason} onChange={(event) => patch({ reason: event.target.value })} />
                <div className="req-period__dates">
                    <EformIdentityFields dept={form.dept} division={form.division} jobTitle={form.jobTitle} onChange={patch} hint={!edit} />
                </div>
            </Section>

            {!edit && needsApprovers(form.kind) && (
                <Section id="approvers" n={5} title="Persetujuan Tanda Tangan" done={sectionDone.approvers} attn={attn === 'approvers'}>
                    <small>{signerIntro(required)}</small>
                    <div className="apk-grid">
                        <ApproverPicker label={approverSlotLabels(form.kind)[0]} optional={!required.manager} hint={FIRST_SIGNER_RULE} value={form.manager ?? emptyApprover()} onChange={(manager) => patch({ manager })} />
                        <ApproverPicker label={approverSlotLabels(form.kind)[1]} optional={!required.gm} value={form.gm ?? emptyApprover()} onChange={(gm) => patch({ gm })} />
                    </div>
                    {signerConflict && <p role="alert" className="req-dialog__error">{signerConflict}</p>}
                </Section>
            )}

            {!edit && (
                <Section id="terms" n={needsApprovers(form.kind) ? 6 : 5} title="Syarat & tanda tangan" done={sectionDone.terms} attn={attn === 'terms'}>
                    <TermsGate kindLabel={LABEL[form.kind]} accepted={form.terms} onAccept={(terms) => patch({ terms })} />

                    {isLegacyFlow ? (
                        <div className="req-sig">
                            <SignaturePicker
                                signerName={userName}
                                submitActionLabel="Kirim permintaan"
                                onChange={(sel) => patch({ signatureSelection: sel, signature: sel?.signatureData ?? null })}
                            />
                        </div>
                    ) : (
                        <div className="opt-sig">
                            <div className="opt-sig__head"><b>Tanda tangan saya di form</b><span className="opt-tag">OPSIONAL</span></div>
                            <small>{noSigners ? 'Tidak wajib. Tempelkan bila TTD Anda perlu tampil di dokumen final.' : 'TTD pemohon boleh dibubuhkan di form kertas bersama atasan. Tidak wajib diisi di sini.'}</small>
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
                </Section>
            )}

            {!edit && !isLegacyFlow && (
                <Section id="upload" n={needsApprovers(form.kind) ? 7 : 6} title={noSigners ? 'Form ber-TTD (tidak wajib)' : 'Form ber-TTD (boleh menyusul)'} done={signedFiles.length > 0}>
                    <div className="sf-create">
                        <EformPdfPreviewCard kind={form.kind} payload={toPreviewPdfPayload(form)} />
                        <EformSignedUploadBox files={signedFiles} onChange={(next) => { setError(''); setSignedFiles(next); }} />
                    </div>
                </Section>
            )}

            {isLegacyFlow && (
                <p className="req-note">IT meninjau lalu menentukan perlu tanda tangan atasan / GM atau tidak. Dokumen dibuat otomatis dari isian ini.</p>
            )}
            {error && <p role="alert" className="req-dialog__error">{error}</p>}
            <div className="req-ffoot req-ffoot--ef">
                <div className="req-ffoot__state">
                    <div className="req-progress" role="progressbar" aria-label="Bagian yang sudah lengkap" aria-valuemin={0} aria-valuemax={counted.length} aria-valuenow={doneCount}>
                        <i style={{ width: `${(doneCount / Math.max(counted.length, 1)) * 100}%` }} />
                    </div>
                    {blocker ? (
                        <p role="status" className="req-note req-ffoot__why">
                            Belum bisa dikirim: {blocker}.{' '}
                            <button type="button" className="req-ffoot__jump" onClick={showMissing}><ArrowDown aria-hidden="true" />Tunjukkan</button>
                        </p>
                    ) : (
                        <p className="req-note req-ffoot__ok"><Check aria-hidden="true" />Semua bagian wajib sudah lengkap</p>
                    )}
                    <span className="req-ffoot__saved">
                        {doneCount} dari {counted.length} bagian lengkap · {edit ? 'Perubahan belum dikirim' : 'Isian tersimpan otomatis'}
                        {!edit && saveTick > 0 && <Check key={saveTick} className="req-ffoot__tick" aria-hidden="true" />}
                    </span>
                </div>
                <div className="req-ffoot__btns">
                    <button type="button" className="req-btn" onClick={() => { clearDraft(); onCancel(); }}>Batal</button>
                    <button type="button" className={`req-btn req-btn--primary req-btn--efb${blocker ? '' : ' is-ready'}`} disabled={busy || Boolean(blocker)} onClick={() => void submit()}>
                        {busy && <Loader2 className="req-spin" aria-hidden="true" />}
                        {busy ? 'Menyimpan…' : edit ? 'Simpan perubahan' : 'Kirim permintaan'}
                    </button>
                </div>
            </div>
        </div>
    );
}

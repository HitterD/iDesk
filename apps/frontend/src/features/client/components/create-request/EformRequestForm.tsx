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
import { EformApplicantSigCard } from './EformApplicantSigCard';
import { EformPdfPreviewCard } from './EformPdfPreviewCard';
import { EformSignedUploadBox } from './EformSignedUploadBox';
import { RequestGuidePanel } from './RequestGuidePanel';
import { draftKey, dropDraftOfKind, hasRequestDraft, useRequestDraft } from './useRequestDraft';
import { signingMethodsFor } from './requestGuideConfig';
import {
    approverConflict, approverSlotLabels, efFirstMissing, efSectionProblems, emptyApprover, emptyEform,
    isIncompleteReasonStarter, isLegacyEform, isVpn2027Form, NAS_SELF_ONLY_NOTE, needsApprovers, REASON_STARTERS, requiredSigners,
    sanitizeEformDraft, toEformPayload, toPreviewPdfPayload, withoutSigners,
    type EformForm, type EformKind, type RequiredSigners, type SignerPolicy, type SignerRuleVersion,
} from './eformRules';
import { hasLegacyVpnSigners, isPdfApproverTooLongError, pickEmpty } from './eformSignerRules';
import { renewalPrefill, type RenewSource } from './eformPrefill';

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

const FIRST_SIGNER_RULE = 'Minimal Assistant Manager atau Manager';
const SIGNER_HOWTO = 'Jabatan terisi otomatis dan bisa diubah bila berbeda; bila nama tidak ada di daftar, isi manual.';

function signerIntro(required: RequiredSigners, vpn2027: boolean): string {
    if (vpn2027) {
        if (required.oneOfManagerOrKadiv && required.gm) return 'Isi salah satu: Kadep atau Kadiv. GM juga wajib.';
        if (required.gm) return 'Hanya GM yang wajib. Kadep dan Kadiv tidak wajib.';
        return 'Kadep, Kadiv, dan GM tidak wajib.';
    }
    if (required.manager && required.gm) return `Pilih dua penandatangan form. ${SIGNER_HOWTO}`;
    if (required.gm) return `Cukup pilih GM. Atasan tidak wajib dan boleh dikosongkan. ${SIGNER_HOWTO}`;
    return `Penandatangan tidak wajib. Kosongkan bila tidak perlu, permintaan langsung ke ICT. ${SIGNER_HOWTO}`;
}

export const EFORM_KINDS: Array<{ group: string; kinds: Array<{ kind: EformKind; label: string }> }> = [
    { group: 'Konektivitas & perangkat', kinds: [{ kind: 'VPN', label: 'VPN' }, { kind: 'WEBSITE', label: 'Website' }, { kind: 'NETWORK', label: 'Network' }, { kind: 'FLASHDISK', label: 'Flashdisk' }] },
    { group: 'Akun & penyimpanan', kinds: [{ kind: 'EMAIL', label: 'Email' }, { kind: 'SYNOLOGY_NAS', label: 'Synology NAS' }] },
];
const LABEL: Record<EformKind, string> = { VPN: 'VPN', WEBSITE: 'Website', NETWORK: 'Network', FLASHDISK: 'Flashdisk', EMAIL: 'Email', SYNOLOGY_NAS: 'Synology NAS' };
const REASON_EXAMPLE: Partial<Record<EformKind, string>> = {
    VPN: 'Contoh: Saya perlu memeriksa pesanan pelanggan dari rumah.',
    WEBSITE: 'Contoh: Membuka situs referensi harga bahan baku untuk laporan bulanan.',
    FLASHDISK: 'Contoh: Memindahkan arsip audit ke komputer ruang rapat.',
};

interface EformRequestFormProps {
    userId: string;
    userName: string;
    userDepartment: string;
    userJobTitle?: string;
    signerPolicy?: SignerPolicy;
    /** Active rule version for new VPN requests (`'VPN_2027'`). Omit for legacy edit/tests. */
    signerRuleVersion?: SignerRuleVersion | null;
    /** Server-supplied `vpnRequired` from GET /request-flow/eform/signer-policy. */
    vpnRequired?: RequiredSigners | null;
    /** Selected target requester ID when Admin/OPS Support files on someone's behalf. */
    requesterId?: string;
    isDelegated?: boolean;
    creatorName?: string;
    today: string;
    renew?: RenewSource;
    edit?: { initial: EformForm; ticketId: string };
    onSubmit: (payload: Record<string, unknown>, files?: File[]) => Promise<unknown>;
    onCancel: () => void;
}

/** Unified E-Form request form supporting VPN 2027 (3 columns: Kadep | Kadiv | GM) and legacy 2-slot forms. */
export function EformRequestForm({
    userId, userName, userDepartment, userJobTitle = '',
    signerPolicy = 'STANDARD', signerRuleVersion = null, vpnRequired = null,
    requesterId, isDelegated = false, creatorName,
    today, renew, edit, onSubmit, onCancel,
}: EformRequestFormProps) {
    const delegatedId = isDelegated && requesterId ? requesterId : undefined;
    const baseInitial = renew
        ? { ...renewalPrefill(renew, today, userDepartment), signerRuleVersion: renew.eform.formType === 'VPN' ? signerRuleVersion : null }
        : { ...emptyEform('VPN', today, signerRuleVersion), dept: userDepartment, jobTitle: userJobTitle };
    const formDraftKey = edit
        ? `idesk:req-edit:${userId}:${edit.ticketId}`
        : draftKey(userId, renew ? `eform-renew-${renew.ticketId}` : delegatedId ? `eform-for-${delegatedId}` : 'eform');
    const [restored] = useState(() => {
        if (delegatedId) dropDraftOfKind(formDraftKey, 'SYNOLOGY_NAS');
        return hasRequestDraft(formDraftKey);
    });
    const [legacyDraftNotice] = useState(() => {
        if (edit || delegatedId || !signerRuleVersion) return false;
        try {
            const raw = localStorage.getItem(formDraftKey);
            if (!raw) return false;
            const parsed = JSON.parse(raw) as unknown;
            return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed) && hasLegacyVpnSigners(parsed as Record<string, unknown>));
        } catch {
            return false;
        }
    });
    const [form, setForm, clearDraft] = useRequestDraft<EformForm>(
        formDraftKey,
        edit?.initial ?? baseInitial,
        edit ? undefined : (saved, init) => sanitizeEformDraft(saved, init, signerRuleVersion),
    );
    const [kindChosen, setKindChosen] = useState(Boolean(edit || renew) || restored);
    const [signedFiles, setSignedFiles] = useState<File[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [submitAttempted, setSubmitAttempted] = useState(false);
    const [pendingStarter, setPendingStarter] = useState<{ label: string; prefix: string } | null>(null);
    const savedSig = useSavedSignature();
    const reasonRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (!edit && ((userDepartment && !form.dept) || (userJobTitle && !form.jobTitle))) {
            setForm({ ...form, dept: form.dept || userDepartment, jobTitle: form.jobTitle || userJobTitle });
        }
    }, [edit, userDepartment, userJobTitle]);

    useEffect(() => {
        if (!edit && form.useAppApproval) setForm({ ...form, useAppApproval: false });
    }, [edit, form.useAppApproval]);

    const patch = (change: Partial<EformForm>) => { setError(''); setForm({ ...form, ...change }); };
    const isLegacyFlow = edit ? false : isLegacyEform(form);
    const vpn2027 = !edit && isVpn2027Form({ kind: form.kind, signerRuleVersion: form.signerRuleVersion ?? signerRuleVersion });
    const activeForm: EformForm = vpn2027 ? { ...form, signerRuleVersion: 'VPN_2027' } : form;

    const chooseKind = (kind: EformKind) => {
        setSignedFiles([]);
        setSubmitAttempted(false);
        setPendingStarter(null);
        patch({
            ...emptyEform(kind, form.from, kind === 'VPN' ? signerRuleVersion : null),
            dept: form.dept, division: form.division, jobTitle: form.jobTitle,
            reason: form.reason, terms: false, signature: null, signatureSourceOpt: undefined,
            useSavedSignatureOpt: false, managerId: form.managerId, manager: form.manager,
            kadiv: kind === 'VPN' ? form.kadiv : emptyApprover(), gm: form.gm,
        });
    };

    const isDelegatedNasDraft = Boolean(!edit && delegatedId && activeForm.kind === 'SYNOLOGY_NAS');
    const first = efFirstMissing(activeForm, Boolean(edit), userName, userId, signerPolicy, vpnRequired, isDelegatedNasDraft);
    const blocker = first?.problem ?? '';
    const problems = new Map(efSectionProblems(activeForm, Boolean(edit), userName, userId, signerPolicy, vpnRequired, isDelegatedNasDraft));
    const required = requiredSigners(signerPolicy, activeForm.kind, activeForm.signerRuleVersion, vpnRequired);
    const signerConflict = approverConflict(activeForm, userName, userId);
    const approverErr = problems.get('approvers') ?? '';
    const showApproverAlert = Boolean(signerConflict) || (submitAttempted && Boolean(approverErr));
    const approverAlertText = signerConflict || approverErr;
    const noSigners = vpn2027
        ? !required.gm && !required.oneOfManagerOrKadiv && !required.manager && !required.kadiv && withoutSigners(activeForm)
        : !required.manager && !required.gm && withoutSigners(activeForm);

    const sectionDone = {
        kind: kindChosen,
        detail: kindChosen && !problems.get('detail'),
        period: !problems.get('period'),
        reason: !problems.get('reason'),
        approvers: !problems.get('approvers'),
        terms: !problems.get('terms') && !problems.get('signature'),
    };
    const counted = (Object.keys(sectionDone) as Array<keyof typeof sectionDone>).filter((key) =>
        (key !== 'approvers' || needsApprovers(activeForm.kind)) && (!edit || (key !== 'terms' && key !== 'approvers')) && !(isDelegatedNasDraft && key === 'terms'),
    );
    const doneCount = counted.filter((key) => sectionDone[key]).length;
    const sectionOf = (section: string): string => (section === 'signature' ? 'terms' : section);
    const [attn, setAttn] = useState('');
    const rootRef = useRef<HTMLDivElement>(null);

    const showMissing = () => {
        if (!first) return;
        if (first.section === 'approvers') setSubmitAttempted(true);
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

    const [saveTick, setSaveTick] = useState(0);
    const firstSave = useRef(true);
    useEffect(() => {
        if (firstSave.current) { firstSave.current = false; return; }
        setSaveTick((tick) => tick + 1);
    }, [form]);

    const submit = async () => {
        if (blocker) {
            setSubmitAttempted(true);
            showMissing();
            return;
        }
        setBusy(true);
        try {
            const payload = toEformPayload(activeForm, userName, Boolean(edit), delegatedId);
            await (signedFiles.length > 0 && !isLegacyFlow && !edit ? onSubmit(payload, signedFiles) : onSubmit(payload));
            if (!delegatedId && activeForm.signatureSelection?.saveForNext) notifySavedSignatureChanged();
            if (!edit) clearDraft();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengirim permintaan. Coba lagi.');
        } finally {
            setBusy(false);
        }
    };

    const kindButton = ({ kind, label }: { kind: EformKind; label: string }) => (
        <button key={kind} type="button" className={kindChosen && activeForm.kind === kind ? 'is-on' : ''} aria-pressed={kindChosen && activeForm.kind === kind}
            disabled={Boolean(edit)} onClick={() => { setKindChosen(true); if (kind !== activeForm.kind) chooseKind(kind); }}>{label}</button>
    );

    const kadepFilled = !pickEmpty(activeForm.manager);
    const kadivFilled = !pickEmpty(activeForm.kadiv);
    const oneOfActive = Boolean(vpn2027 && required.oneOfManagerOrKadiv);
    const kadepBadge = oneOfActive ? (kadivFilled && !kadepFilled ? 'Tidak wajib' : 'Pilih salah satu') : undefined;
    const kadivBadge = oneOfActive ? (kadepFilled && !kadivFilled ? 'Tidak wajib' : 'Pilih salah satu') : undefined;
    const starterChips = REASON_STARTERS[activeForm.kind] ?? [];
    const incompleteStarter = isIncompleteReasonStarter(activeForm.reason);
    const signingMethods = signingMethodsFor(activeForm.kind, vpn2027 ? 'VPN_2027' : null, required);

    return (
        <div className="req-form req-form--ef" ref={rootRef}>
            {renew && <div className="req-banner">Mode perpanjangan — isian disalin dari akses sebelumnya. Periksa tanggal lalu kirim.</div>}
            {legacyDraftNotice && (
                <div className="req-banner" role="status">
                    Draf lama berisi penandatangan sebelumnya. Pilih ulang penandatangan sesuai aturan baru (Kadep, Kadiv, GM).
                </div>
            )}

            <Section id="kind" n={1} title="Akses apa yang dibutuhkan?" done={sectionDone.kind}>
                {edit || renew ? EFORM_KINDS.map(({ group, kinds }) => (
                    <div key={group}><small>{group}</small><div className="req-kindgrid">{kinds.map(kindButton)}</div></div>
                )) : (
                    <div className="req-kindgrid req-kindgrid--create" role="group" aria-label="Jenis akses">
                        {EFORM_KINDS.flatMap(({ kinds }) => kinds.filter(({ kind }) => !delegatedId || kind !== 'SYNOLOGY_NAS').map(kindButton))}
                    </div>
                )}
                {delegatedId && <p className="req-note">{NAS_SELF_ONLY_NOTE}</p>}
                {isDelegatedNasDraft && (
                    <div className="req-banner" role="status">
                        ICT mengisi draf Synology NAS ini. Setelah dikirim, pemohon akan diberi notifikasi untuk memeriksa isian, menandatangani, dan mengirim sendiri (tanpa TTD pembuat).
                    </div>
                )}
                {!edit && (kindChosen
                    ? <RequestGuidePanel kind={activeForm.kind} userId={userId} signerPolicy={signerPolicy} signerRuleVersion={signerRuleVersion} vpnRequired={vpnRequired} />
                    : <p className="gd-wait"><Info aria-hidden="true" />Pilih jenis akses untuk melihat alur dan ketentuannya.</p>)}
            </Section>

            <Section id="detail" n={2} title={`Detail akses ${LABEL[activeForm.kind]}`} done={sectionDone.detail} attn={attn === 'detail'}>
                <EformTypeFields form={activeForm} patch={patch} />
            </Section>

            <Section id="period" n={3} title="Berapa lama?" done={sectionDone.period} attn={attn === 'period'}>
                <small>{['VPN', 'NETWORK', 'FLASHDISK'].includes(activeForm.kind) ? 'Maksimal 12 bulan. Bisa diperpanjang nanti.' : 'Boleh permanen.'}</small>
                <PeriodPicker kind={activeForm.kind} from={activeForm.from} to={activeForm.to} onChange={({ from, to }) => patch({ from, to })} />
            </Section>

            <Section id="reason" n={4} title="Untuk keperluan apa? *" done={sectionDone.reason} attn={attn === 'reason'}>
                <small className="ef-reason-hint">Jelaskan pekerjaan yang memerlukan {LABEL[activeForm.kind]} dengan kata-kata Anda sendiri.</small>
                {REASON_EXAMPLE[activeForm.kind] && <small className="ef-reason-ex">{REASON_EXAMPLE[activeForm.kind]}</small>}
                {starterChips.length > 0 && (
                    <div className="req-period__chips">
                        {starterChips.map(({ label, prefix }) => (
                            <button
                                key={prefix}
                                type="button"
                                className={activeForm.reason.startsWith(prefix) ? 'is-on' : ''}
                                aria-pressed={activeForm.reason.startsWith(prefix)}
                                onClick={() => {
                                    const current = activeForm.reason;
                                    if (!current.trim() || isIncompleteReasonStarter(current)) {
                                        setPendingStarter(null);
                                        patch({ reason: prefix });
                                        reasonRef.current?.focus();
                                        return;
                                    }
                                    setPendingStarter({ label, prefix });
                                }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                )}
                {pendingStarter && (
                    <div className="ef-starter-confirm" role="status" aria-label="Konfirmasi ganti teks keperluan">
                        <span>Teks keperluan yang sudah Anda tulis tidak langsung ditimpa. Ganti dengan contoh &ldquo;{pendingStarter.label}&rdquo;?</span>
                        <div className="ef-starter-confirm__btns">
                            <button
                                type="button"
                                className="req-btn req-btn--sm"
                                onClick={() => {
                                    patch({ reason: pendingStarter.prefix });
                                    setPendingStarter(null);
                                    reasonRef.current?.focus();
                                }}
                            >
                                Ganti teks
                            </button>
                            <button
                                type="button"
                                className="req-btn req-btn--sm"
                                onClick={() => {
                                    setPendingStarter(null);
                                    reasonRef.current?.focus();
                                }}
                            >
                                Batal
                            </button>
                        </div>
                    </div>
                )}
                <textarea
                    ref={reasonRef}
                    aria-label="Keperluan"
                    placeholder="Tuliskan keperluan Anda"
                    value={activeForm.reason}
                    onChange={(event) => patch({ reason: event.target.value })}
                />
                {incompleteStarter && (
                    <p role="status" className="req-dialog__error ef-inline-warn">
                        Lengkapi contoh dengan pekerjaan Anda sebelum mengirim.
                    </p>
                )}
                <div className="req-period__dates">
                    <EformIdentityFields
                        dept={activeForm.dept}
                        division={activeForm.division}
                        jobTitle={activeForm.jobTitle}
                        onChange={patch}
                        hint={!edit}
                        hintText={delegatedId ? `Terisi otomatis dari profil ${userName}${creatorName ? ` (dibuat oleh ${creatorName})` : ''}; bisa diubah bila berbeda.` : undefined}
                    />
                </div>
            </Section>

            {!edit && needsApprovers(activeForm.kind) && (
                <Section id="approvers" n={5} title="Persetujuan Tanda Tangan" done={sectionDone.approvers} attn={attn === 'approvers'}>
                    <small>{signerIntro(required, vpn2027)}</small>
                    {vpn2027 ? (
                        <div className="apk-grid apk-grid--3">
                            <ApproverPicker
                                label="Kadep"
                                optional={!oneOfActive}
                                badgeText={kadepBadge}
                                requesterId={delegatedId}
                                value={activeForm.manager ?? emptyApprover()}
                                onChange={(manager) => patch({ manager })}
                            />
                            <ApproverPicker
                                label="Kadiv"
                                optional={!oneOfActive}
                                badgeText={kadivBadge}
                                requesterId={delegatedId}
                                value={activeForm.kadiv ?? emptyApprover()}
                                onChange={(kadiv) => patch({ kadiv })}
                            />
                            <ApproverPicker
                                label="GM"
                                optional={!required.gm}
                                requesterId={delegatedId}
                                value={activeForm.gm ?? emptyApprover()}
                                onChange={(gm) => patch({ gm })}
                            />
                        </div>
                    ) : (
                        <div className="apk-grid">
                            <ApproverPicker label={approverSlotLabels(activeForm.kind)[0]} optional={!required.manager} hint={FIRST_SIGNER_RULE} requesterId={delegatedId} value={activeForm.manager ?? emptyApprover()} onChange={(manager) => patch({ manager })} />
                            <ApproverPicker label={approverSlotLabels(activeForm.kind)[1]} optional={!required.gm} requesterId={delegatedId} value={activeForm.gm ?? emptyApprover()} onChange={(gm) => patch({ gm })} />
                        </div>
                    )}
                    {showApproverAlert && <p role="alert" className="req-dialog__error">{approverAlertText}</p>}
                </Section>
            )}

            {!edit && (
                <Section id="terms" n={needsApprovers(activeForm.kind) ? 6 : 5} title={isDelegatedNasDraft ? 'Serah-terima & tanda tangan pemohon' : 'Syarat & tanda tangan'} done={isDelegatedNasDraft ? true : sectionDone.terms} attn={attn === 'terms'}>
                    {isDelegatedNasDraft ? (
                        <div className="opt-sig ef-sig-disabled" role="note">
                            <div className="opt-sig__head">
                                <b>TTD &amp; persetujuan syarat oleh pemohon</b>
                                <span className="opt-tag">Serah-terima</span>
                            </div>
                            <small>
                                TTD pembuat tidak ditempel. Pemohon akan diberi notifikasi untuk memeriksa isian, menyetujui syarat, menandatangani, dan mengirim sendiri.
                            </small>
                        </div>
                    ) : (
                        <>
                            <TermsGate kindLabel={LABEL[activeForm.kind]} accepted={activeForm.terms} onAccept={(terms) => patch({ terms })} />

                            {isLegacyFlow ? (
                                delegatedId ? (
                                    <div className="opt-sig ef-sig-disabled" role="note">
                                        <div className="opt-sig__head">
                                            <b>TTD pemohon di form</b>
                                            <span className="opt-tag">Tidak ditempel</span>
                                        </div>
                                        <small>
                                            TTD pemohon tidak ditempel saat membuat E-Form untuk user lain. Pemohon akan menandatangani form ber-TTD sebelum diunggah.
                                        </small>
                                    </div>
                                ) : (
                                    <div className="req-sig">
                                        <SignaturePicker
                                            signerName={userName}
                                            submitActionLabel="Kirim permintaan"
                                            onChange={(sel) => patch({ signatureSelection: sel, signature: sel?.signatureData ?? null })}
                                        />
                                    </div>
                                )
                            ) : (
                                <EformApplicantSigCard
                                    signerName={userName}
                                    noSigners={noSigners}
                                    hasSavedSignature={Boolean(savedSig.hasSignature)}
                                    savedPreviewUrl={savedSig.previewUrl}
                                    signature={activeForm.signature}
                                    useSavedSignature={Boolean(activeForm.useSavedSignatureOpt)}
                                    disabledForDelegation={Boolean(delegatedId)}
                                    onChange={patch}
                                />
                            )}
                        </>
                    )}
                </Section>
            )}

            {!edit && !isLegacyFlow && (
                <Section id="upload" n={needsApprovers(activeForm.kind) ? 7 : 6} title={noSigners ? 'Form ber-TTD (tidak wajib)' : 'Form ber-TTD (boleh menyusul)'} done={signedFiles.length > 0}>
                    <div className="sf-create">
                        <p className="sf-create__lead">
                            {noSigners
                                ? 'Tidak wajib untuk permintaan tanpa penandatangan. Form sistem tetap dibuat.'
                                : 'Wajib sebelum akses diberikan. Unggah form lengkap, bukan gambar TTD saja.'}
                        </p>
                        {!noSigners && (
                            <div className="gd-methods sf-create__methods">
                                {signingMethods.map((method) => (
                                    <div key={method.title} className="gd-method">
                                        <b>{method.title}</b>
                                        <p>{method.body}</p>
                                    </div>
                                ))}
                            </div>
                        )}
                        <EformSignedUploadBox files={signedFiles} onChange={(next) => { setError(''); setSignedFiles(next); }} />
                        <EformPdfPreviewCard kind={activeForm.kind} payload={toPreviewPdfPayload(activeForm, delegatedId)} />
                    </div>
                </Section>
            )}

            {isLegacyFlow && (
                <p className="req-note">IT meninjau lalu menentukan perlu tanda tangan atasan / GM atau tidak. Dokumen dibuat otomatis dari isian ini.</p>
            )}
            {error && (
                <div role="alert" className="req-dialog__error ef-server-err">
                    <p>{error}</p>
                    {isPdfApproverTooLongError(error) && (
                        <small>
                            Nama akun terdaftar tidak bisa diubah di form. Klik <b>Ganti</b> lalu pilih <b>+ Nama tidak ada di daftar (isi manual)</b> untuk menyingkat nama atau jabatan.
                        </small>
                    )}
                </div>
            )}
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
                    <button
                        type="button"
                        className={`req-btn req-btn--primary req-btn--efb${blocker ? ' is-locked' : ' is-ready'}`}
                        disabled={busy}
                        aria-disabled={busy || Boolean(blocker)}
                        onClick={() => void submit()}
                    >
                        {busy && <Loader2 className="req-spin" aria-hidden="true" />}
                        {busy ? 'Menyimpan…' : edit ? 'Simpan perubahan' : isDelegatedNasDraft ? 'Kirim draf ke pemohon' : 'Kirim permintaan'}
                    </button>
                </div>
            </div>
        </div>
    );
}

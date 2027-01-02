import type { EformForm, EformKind } from './eformRules';

/** Per-request rule version matching backend `signer-policy.ts`; null/undefined = legacy 2-column form. */
export type SignerRuleVersion = 'VPN_2027';
export const VPN_2027_RULE_VERSION: SignerRuleVersion = 'VPN_2027';

/** One signer slot: a registered employee (`userId`, name and job title copied from the account) or a typed person. */
export interface ApproverPick { userId?: string; name: string; jobTitle: string; manual: boolean }
export const emptyApprover = (): ApproverPick => ({ name: '', jobTitle: '', manual: false });

/** Which signers this requester has to name; the server decides it from their level and checks it again (`signer-policy.ts`). */
export type SignerPolicy = 'STANDARD' | 'GM_ONLY' | 'OPTIONAL';
export interface RequiredSigners {
    manager: boolean;
    gm: boolean;
    kadiv?: boolean;
    oneOfManagerOrKadiv?: boolean;
}

export interface ServerSignerPolicyResponse {
    policy: SignerPolicy;
    vpnRuleVersion?: SignerRuleVersion;
    vpnRequired?: RequiredSigners;
    slotMapping?: { manager: 'Kadep'; kadiv: 'Kadiv'; gm: 'GM' };
    requester?: { id: string; fullName: string; jobTitle: string; department: string; site: string };
}

export const APPROVER_TEXT_MIN = 2;

export const isVpn2027Form = (form: { kind?: EformKind; signerRuleVersion?: SignerRuleVersion | null }): boolean =>
    form.kind === 'VPN' && form.signerRuleVersion === VPN_2027_RULE_VERSION;

export function requiredSigners(
    policy: SignerPolicy,
    kind: EformKind,
    ruleVersion?: SignerRuleVersion | null,
    vpnRequiredOverride?: RequiredSigners | null,
): RequiredSigners {
    if (ruleVersion === VPN_2027_RULE_VERSION && kind === 'VPN') {
        if (vpnRequiredOverride) return vpnRequiredOverride;
        if (policy === 'OPTIONAL') return { manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false };
        return { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: policy === 'STANDARD' };
    }
    if (policy === 'OPTIONAL') return { manager: false, gm: false };
    return { manager: !(policy === 'GM_ONLY' && kind === 'VPN'), gm: true };
}

/** Every kind but Synology NAS names its signers up front. */
export const needsApprovers = (kind: EformKind): boolean => kind !== 'SYNOLOGY_NAS';

export const approverSlotLabels = (kind: EformKind, ruleVersion?: SignerRuleVersion | null): string[] => {
    if (kind === 'VPN' && ruleVersion === VPN_2027_RULE_VERSION) return ['Kadep', 'Kadiv', 'GM'];
    return kind === 'VPN' ? ['Atasan', 'GM'] : ['Atasan langsung', 'Atasan tidak langsung'];
};

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const longEnough = (text: string): boolean => text.trim().length >= APPROVER_TEXT_MIN;
export const pickReady = (pick?: ApproverPick): boolean =>
    Boolean(pick && (pick.userId || (longEnough(pick.name) && longEnough(pick.jobTitle))));
export const pickEmpty = (pick?: ApproverPick): boolean =>
    !pick || (!pick.userId && !pick.name.trim() && !pick.jobTitle.trim());

/** No signer at all: the request goes straight to ICT. */
export const withoutSigners = (form: Pick<EformForm, 'kind' | 'manager' | 'kadiv' | 'gm' | 'signerRuleVersion'>): boolean =>
    needsApprovers(form.kind)
    && pickEmpty(form.manager)
    && (!isVpn2027Form(form) || pickEmpty(form.kadiv))
    && pickEmpty(form.gm);

function pickProblem(pick: ApproverPick | undefined, label: string): string {
    if (pickReady(pick)) return '';
    if (pick?.manual) {
        if (!longEnough(pick.name)) return `${label}: nama lengkap minimal ${APPROVER_TEXT_MIN} huruf`;
        return `${label}: jabatan minimal ${APPROVER_TEXT_MIN} huruf`;
    }
    return `Pilih ${label.toLowerCase()} (atau isi nama dan jabatannya)`;
}

type SignerFormSlice = Pick<EformForm, 'kind' | 'manager' | 'kadiv' | 'gm' | 'signerRuleVersion'>;

function activeSlots(form: SignerFormSlice): Array<{ label: string; pick?: ApproverPick }> {
    if (isVpn2027Form(form)) {
        return [
            { label: 'Kadep', pick: form.manager },
            { label: 'Kadiv', pick: form.kadiv },
            { label: 'GM', pick: form.gm },
        ];
    }
    const [first, second] = approverSlotLabels(form.kind);
    return [
        { label: first, pick: form.manager },
        { label: second, pick: form.gm },
    ];
}

/** A signer who may not be one: the requester, or the same person twice. */
export function approverConflict(form: SignerFormSlice, requesterName: string, requesterId = ''): string {
    if (!needsApprovers(form.kind)) return '';
    const ready = activeSlots(form).filter((s): s is { label: string; pick: ApproverPick } => pickReady(s.pick));
    for (const { label, pick } of ready) {
        if ((pick.userId && pick.userId === requesterId) || (requesterName && sameText(pick.name, requesterName))) {
            return `${label} tidak boleh diri sendiri`;
        }
    }
    for (let i = 0; i < ready.length; i += 1) {
        for (let j = i + 1; j < ready.length; j += 1) {
            const a = ready[i];
            const b = ready[j];
            if ((a.pick.userId && a.pick.userId === b.pick.userId) || sameText(a.pick.name, b.pick.name)) {
                const secondLabel = form.kind === 'VPN' ? b.label : b.label.toLowerCase();
                return `${a.label} dan ${secondLabel} harus orang yang berbeda`;
            }
        }
    }
    return '';
}

/** What is wrong with the signers; empty when valid. Partially typed manual signers must be completed. */
export function approverProblem(
    form: SignerFormSlice,
    requesterName: string,
    requesterId = '',
    policy: SignerPolicy = 'STANDARD',
    vpnRequiredOverride?: RequiredSigners | null,
): string {
    if (!needsApprovers(form.kind)) return '';
    const required = requiredSigners(policy, form.kind, form.signerRuleVersion, vpnRequiredOverride);
    if (isVpn2027Form(form)) {
        const kadepMissing = !pickEmpty(form.manager) ? pickProblem(form.manager, 'Kadep') : '';
        const kadivMissing = !pickEmpty(form.kadiv) ? pickProblem(form.kadiv, 'Kadiv') : '';
        const oneOfMissing = required.oneOfManagerOrKadiv && pickEmpty(form.manager) && pickEmpty(form.kadiv)
            ? 'Isi salah satu: Kadep atau Kadiv'
            : '';
        const gmMissing = !required.gm && pickEmpty(form.gm)
            ? ''
            : pickEmpty(form.gm)
                ? 'Pilih GM atau isi nama dan jabatannya'
                : pickProblem(form.gm, 'GM');
        const missing = kadepMissing || kadivMissing || oneOfMissing || gmMissing;
        return missing || approverConflict(form, requesterName, requesterId);
    }
    const [first, second] = approverSlotLabels(form.kind);
    const manager = !required.manager && pickEmpty(form.manager) ? null : form.manager;
    const gm = !required.gm && pickEmpty(form.gm) ? null : form.gm;
    const missing = (manager === null ? '' : pickProblem(manager, first)) || (gm === null ? '' : pickProblem(gm, second));
    return missing || approverConflict(form, requesterName, requesterId);
}

/** `{ manager?, kadiv?, gm? }` of a request body; `kadiv` is sent ONLY for VPN_2027. */
export function approversPayload(form: SignerFormSlice): Record<string, unknown> {
    if (!needsApprovers(form.kind)) return {};
    const one = (pick?: ApproverPick) => (
        pick && pickReady(pick)
            ? (pick.userId
                ? { userId: pick.userId, ...(pick.jobTitle.trim() ? { jobTitle: pick.jobTitle.trim() } : {}) }
                : { name: pick.name.trim(), jobTitle: pick.jobTitle.trim() })
            : undefined
    );
    const manager = one(form.manager);
    const kadiv = isVpn2027Form(form) ? one(form.kadiv) : undefined;
    const gm = one(form.gm);
    return { ...(manager ? { manager } : {}), ...(kadiv ? { kadiv } : {}), ...(gm ? { gm } : {}) };
}

function safeApprover(raw: unknown): ApproverPick {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyApprover();
    const rec = raw as Record<string, unknown>;
    return {
        ...(typeof rec.userId === 'string' && rec.userId.trim() ? { userId: rec.userId } : {}),
        name: typeof rec.name === 'string' ? rec.name : '',
        jobTitle: typeof rec.jobTitle === 'string' ? rec.jobTitle : '',
        manual: Boolean(rec.manual),
    };
}

/** Detects whether a saved draft holds legacy signer data that must not carry over to VPN_2027. */
export function hasLegacyVpnSigners(saved: Record<string, unknown>): boolean {
    if (saved.kind !== 'VPN' || saved.signerRuleVersion === VPN_2027_RULE_VERSION) return false;
    if (typeof saved.managerId === 'string' && saved.managerId.trim()) return true;
    if ('atasan' in saved || 'atasanLangsung' in saved || 'atasanTidakLangsung' in saved) return true;
    const mgr = safeApprover(saved.manager);
    const gm = safeApprover(saved.gm);
    return !pickEmpty(mgr) || !pickEmpty(gm);
}

/**
 * Guards restored localStorage drafts so legacy pre-2027 VPN drafts (with old Atasan / useAppApproval)
 * never crash the form or submit under legacy rules.
 */
export function sanitizeEformDraft(
    saved: Record<string, unknown>,
    initial: EformForm,
    activeRuleVersion?: SignerRuleVersion | null,
): EformForm {
    const rest: Record<string, unknown> = { ...saved };
    delete rest.atasan;
    delete rest.atasanLangsung;
    delete rest.atasanTidakLangsung;
    const merged: EformForm = {
        ...initial,
        ...(rest as Partial<EformForm>),
        useAppApproval: false,
        manager: safeApprover(saved.manager),
        kadiv: safeApprover(saved.kadiv),
        gm: safeApprover(saved.gm),
    };
    const isLegacyVpn = merged.kind === 'VPN' && activeRuleVersion === VPN_2027_RULE_VERSION && saved.signerRuleVersion !== VPN_2027_RULE_VERSION;
    if (isLegacyVpn && hasLegacyVpnSigners(saved)) {
        merged.managerId = '';
        merged.manager = emptyApprover();
        merged.kadiv = emptyApprover();
        merged.gm = emptyApprover();
    }
    if (merged.kind === 'VPN' && activeRuleVersion === VPN_2027_RULE_VERSION) {
        merged.signerRuleVersion = VPN_2027_RULE_VERSION;
    } else if (merged.kind !== 'VPN') {
        merged.kadiv = emptyApprover();
        merged.signerRuleVersion = null;
    }
    return merged;
}

/** Helper to detect backend 400 PDF column text-fit errors so the UI can guide the user to manual input. */
export const isPdfApproverTooLongError = (message: string): boolean =>
    /terlalu panjang untuk dicetak di kolom PDF/i.test(message);

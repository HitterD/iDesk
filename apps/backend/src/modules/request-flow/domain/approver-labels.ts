import type { ApprovalRoute } from './approval-route';
import type { ApprovalStep } from './approval-phase';
import type { RequestKind } from './request-kind';

import { isVpn2027 } from './signer-policy';

/**
 * The single source of approver labels (chat, notifications, e-mail, PDF, phase chip). Only the text changes: the stored
 * values stay MANAGER / GM (plus KADIV slot for VPN_2027). VPN_2027 uses "Kadep / Kadiv / GM"; legacy VPN keeps its
 * paper form's wording ("Atasan / GM"); every other e-form and hardware request uses "Atasan langsung / Atasan tidak langsung".
 */
export interface ApproverLabels {
    /** Step names, e.g. "Atasan langsung" or "Kadep". */
    step: Record<ApprovalStep, string>;
    /** Third column label on VPN_2027 requests ("Kadiv"). */
    kadiv?: string;
    /** Route names as IT picks them in the review dialog. */
    route: Record<ApprovalRoute, string>;
    /** Phase chip while a step waits, e.g. "Menunggu Atasan langsung". */
    waiting: Record<ApprovalStep, string>;
    /** Printed under a signature when the signer has no job title on record. */
    fallbackTitle: Record<ApprovalStep, string>;
}

export interface LabelSubject {
    kind: RequestKind;
    /** E-form type (VPN, WEBSITE, …); ignored for hardware. */
    formType?: string | null;
    /** Per-request rule version (`'VPN_2027'` uses Kadep / Kadiv / GM). */
    signerRuleVersion?: string | null;
}

const VPN_FORM_TYPE = 'VPN';

const VPN_LABELS: ApproverLabels = {
    step: { MANAGER: 'Atasan', GM: 'GM' },
    route: { NONE: 'Tanpa persetujuan', MANAGER: 'Atasan saja', MANAGER_GM: 'Atasan + GM' },
    waiting: { MANAGER: 'Menunggu Atasan', GM: 'Menunggu GM' },
    fallbackTitle: { MANAGER: 'Kepala Departemen', GM: 'General Manager' },
};

const VPN_2027_LABELS: ApproverLabels = {
    step: { MANAGER: 'Kadep', GM: 'GM' },
    kadiv: 'Kadiv',
    route: { NONE: 'Tanpa persetujuan', MANAGER: 'Kadep/Kadiv saja', MANAGER_GM: 'Kadep/Kadiv + GM' },
    waiting: { MANAGER: 'Menunggu Kadep', GM: 'Menunggu GM' },
    fallbackTitle: { MANAGER: 'Kepala Departemen', GM: 'General Manager' },
};

const DIRECT_LABELS: ApproverLabels = {
    step: { MANAGER: 'Atasan langsung', GM: 'Atasan tidak langsung' },
    route: { NONE: 'Tanpa persetujuan', MANAGER: 'Atasan langsung saja', MANAGER_GM: 'Atasan langsung + Atasan tidak langsung' },
    waiting: { MANAGER: 'Menunggu Atasan langsung', GM: 'Menunggu Atasan tidak langsung' },
    fallbackTitle: { MANAGER: 'Atasan langsung', GM: 'Atasan tidak langsung' },
};

export function usesVpnLabels(subject: LabelSubject): boolean {
    return subject.kind === 'EFORM' && subject.formType === VPN_FORM_TYPE;
}

export function approverLabels(subject: LabelSubject): ApproverLabels {
    if (!usesVpnLabels(subject)) return DIRECT_LABELS;
    return isVpn2027(subject) ? VPN_2027_LABELS : VPN_LABELS;
}

/** Labels for a loaded flow (hardware request or e-form). */
export function labelsOfFlow(ctx: {
    kind: RequestKind;
    eform?: { formType?: string | null } | null;
    flow?: { signerRuleVersion?: string | null } | null;
}): ApproverLabels {
    return approverLabels({
        kind: ctx.kind,
        formType: ctx.eform?.formType ?? null,
        signerRuleVersion: ctx.flow?.signerRuleVersion ?? null,
    });
}

/** Review-time validation messages that name the approvers. */
export function approverMessages(labels: ApproverLabels) {
    const { MANAGER: mgr, GM: gm } = labels.step;
    // Mid-sentence the title keeps an acronym (GM) as is.
    const lower = (label: string) => (label === label.toUpperCase() ? label : label.toLowerCase());
    return {
        managerSigned: `${mgr} sudah menandatangani; ${lower(mgr)} tidak bisa diganti`,
        gmSigned: `${gm} sudah menandatangani; ${lower(gm)} tidak bisa diganti`,
        managerRequired: `Pilih ${lower(mgr)} penyetuju`,
        gmRequired: `Pilih ${lower(gm)} penyetuju`,
        managerSelf: `${mgr} tidak boleh pemohon sendiri`,
        gmSelf: `${gm} tidak boleh pemohon sendiri`,
        sameSigner: `${mgr} dan ${gm} harus orang yang berbeda`,
        inactive: `${mgr} atau ${gm} yang dipilih tidak ditemukan atau tidak aktif`,
        otherSite: `${mgr} dan ${gm} harus pegawai di site yang sama dengan tiket`,
    };
}

import type { ApprovalRoute } from './approval-route';
import type { ApprovalStep } from './approval-phase';
import type { RequestKind } from './request-kind';

/**
 * The single source of approver labels (chat, notifications, e-mail, PDF, phase chip). Only the text changes: the stored
 * values stay MANAGER / GM. VPN keeps its paper form's wording; every other e-form and hardware request uses
 * "Atasan langsung / Atasan tidak langsung".
 */
export interface ApproverLabels {
    /** Step names, e.g. "Atasan langsung". */
    step: Record<ApprovalStep, string>;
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
}

const VPN_FORM_TYPE = 'VPN';

const VPN_LABELS: ApproverLabels = {
    step: { MANAGER: 'Atasan', GM: 'GM' },
    route: { NONE: 'Tanpa persetujuan', MANAGER: 'Atasan saja', MANAGER_GM: 'Atasan + GM' },
    waiting: { MANAGER: 'Menunggu Atasan', GM: 'Menunggu GM' },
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
    return usesVpnLabels(subject) ? VPN_LABELS : DIRECT_LABELS;
}

/** Labels for a loaded flow (hardware request or e-form). */
export function labelsOfFlow(ctx: { kind: RequestKind; eform?: { formType?: string | null } | null }): ApproverLabels {
    return approverLabels({ kind: ctx.kind, formType: ctx.eform?.formType ?? null });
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

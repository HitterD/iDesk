import { EFORM_SIGNER_MODE_LABEL } from './eform-signer-mode';
import type { User } from './entities/user.entity';

/** What the audit log keeps of an account an admin changed. Job title and NIK decide who signs its e-forms. */
export const auditedUser = (u: User) => ({
    email: u.email, fullName: u.fullName, role: u.role, isActive: u.isActive,
    jobTitle: u.jobTitle, employeeId: u.employeeId, eformSignerMode: u.eformSignerMode ?? 'AUTO',
    presetName: u.appliedPresetName ?? null,
});

/** " · Preset: User → Agent" for the description; empty when the preset did not change. */
export function presetChange(before: ReturnType<typeof auditedUser>, after: ReturnType<typeof auditedUser>): string {
    if (before.presetName === after.presetName) return '';
    return ` · Preset: ${before.presetName ?? '-'} → ${after.presetName ?? '-'}`;
}

/** " · TTD E-Form: Otomatis → Cukup GM" for the description; empty when the choice did not change. */
export function signerModeChange(before: ReturnType<typeof auditedUser>, after: ReturnType<typeof auditedUser>): string {
    if (before.eformSignerMode === after.eformSignerMode) return '';
    return ` · TTD E-Form: ${EFORM_SIGNER_MODE_LABEL[before.eformSignerMode]} → ${EFORM_SIGNER_MODE_LABEL[after.eformSignerMode]}`;
}

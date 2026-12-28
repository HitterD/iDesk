/**
 * Which signers this person's own e-forms need, as an admin sets it per account. AUTO follows the job title of an
 * account linked to HRIS; the others are the admin's own decision, for a job title that is empty, wrong or read too high.
 */
export const EFORM_SIGNER_MODES = ['AUTO', 'STANDARD', 'GM_ONLY', 'OPTIONAL'] as const;
export type EFormSignerMode = (typeof EFORM_SIGNER_MODES)[number];

/** As the admin screen names them (audit log). */
export const EFORM_SIGNER_MODE_LABEL: Record<EFormSignerMode, string> = { AUTO: 'Otomatis', STANDARD: 'Atasan dan GM wajib', GM_ONLY: 'Cukup GM', OPTIONAL: 'Opsional' };

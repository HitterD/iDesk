import type { UpdateProfileDto } from './dto/update-profile.dto';

/**
 * Accounts linked to HRIS (they carry an employeeId/NIK) keep their name, department
 * and job title as an admin sets them, so a self-service edit cannot drift away from
 * HRIS and the reports built on departments. Phone number stays self-service.
 */
export const HRIS_LOCKED_PROFILE_FIELDS = ['fullName', 'jobTitle', 'departmentId'] as const;
export type HrisLockedProfileField = typeof HRIS_LOCKED_PROFILE_FIELDS[number];

export const HRIS_PROFILE_LOCK_MESSAGE =
    'Nama, departemen, dan jabatan akun yang terhubung ke HRIS hanya bisa diubah oleh admin.';

interface ProfileOwner {
    employeeId?: string | null;
    fullName?: string | null;
    jobTitle?: string | null;
    departmentId?: string | null;
}

const normalize = (value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    const text = String(value).trim();
    return text === '' ? null : text;
};

/** Locked fields this update would change. Empty when the account has no NIK. */
export function findLockedProfileChanges(owner: ProfileOwner, dto: UpdateProfileDto): HrisLockedProfileField[] {
    if (!normalize(owner.employeeId)) return [];
    return HRIS_LOCKED_PROFILE_FIELDS.filter((field) =>
        dto[field] !== undefined && normalize(dto[field]) !== normalize(owner[field]),
    );
}

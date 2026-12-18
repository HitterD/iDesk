/** Emitted when a user's existing sessions must stop working (deactivation, role change). */
export const USER_SESSIONS_REVOKE_EVENT = 'user.sessions.revoke';

/**
 * Why an account was switched off. Every writer of `users.isActive = false` records one, so an
 * admin can tell an HRIS deactivation from a manual one, and the HRIS sync can bring back only the
 * accounts it switched off itself.
 */
export enum DeactivationReason {
    /** An admin switched the account off from the user page. */
    ADMIN = 'ADMIN',
    /** An admin switched several accounts off at once. */
    BULK = 'BULK',
    /** A user import file set the account to inactive. */
    IMPORT = 'IMPORT',
    /** The nightly HRIS sweep: HRIS lists the employee with a leaving date. */
    HRIS_DEPARTED = 'HRIS_DEPARTED',
}

export interface AccountStatusFields {
    isActive: boolean;
    deactivatedAt: Date | null;
    deactivatedBy: string | null;
    deactivationReason: DeactivationReason | null;
}

/** Columns to write when an account is switched off. `actorId` is null for automated writers. */
export function deactivationFields(
    reason: DeactivationReason,
    actorId: string | null,
    now: Date = new Date(),
): AccountStatusFields {
    return { isActive: false, deactivatedAt: now, deactivatedBy: actorId, deactivationReason: reason };
}

/** Columns to write when an account is switched (back) on: the old deactivation record is cleared. */
export function activationFields(): AccountStatusFields {
    return { isActive: true, deactivatedAt: null, deactivatedBy: null, deactivationReason: null };
}

export function accountStatusFields(
    isActive: boolean,
    reason: DeactivationReason,
    actorId: string | null,
): AccountStatusFields {
    return isActive ? activationFields() : deactivationFields(reason, actorId);
}

/**
 * HRIS and iDesk do not always write a NIK the same way (stray spaces, letter case), and an
 * exact comparison made the nightly sweep treat active employees as departed.
 */
export function normalizeNik(nik: string | null | undefined): string {
    return (nik ?? '').trim().toUpperCase();
}

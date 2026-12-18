/**
 * Why the app signed the user out, carried to the login page as `?reason=` so it can say what
 * happened instead of only showing the form again. The backend sends the cause as `errorCode`
 * with a refused /auth/refresh (session.service.ts SESSION_END_REASON).
 */
export type LogoutReason = 'expired' | 'disabled' | 'replaced' | 'revoked';

const REASON_BY_ERROR_CODE: Record<string, LogoutReason> = {
    ACCOUNT_DISABLED: 'disabled',
    SESSION_REPLACED: 'replaced',
    SESSION_REVOKED: 'revoked',
    SESSION_EXPIRED: 'expired',
};

export interface LogoutNotice {
    tone: 'warning' | 'error';
    title: string;
    details: string;
}

export const LOGOUT_NOTICES: Record<LogoutReason, LogoutNotice> = {
    expired: { tone: 'warning', title: 'Sesi berakhir', details: 'Silakan login kembali untuk melanjutkan.' },
    disabled: {
        tone: 'error',
        title: 'Akun Anda dinonaktifkan',
        details: 'Anda dikeluarkan karena akun ini sudah tidak aktif. Hubungi administrator iDesk untuk mengaktifkannya kembali.',
    },
    replaced: {
        tone: 'warning',
        title: 'Akun ini login di perangkat lain',
        details: 'Sesi di perangkat ini berakhir karena akun yang sama login di perangkat atau browser lain. Silakan login kembali.',
    },
    revoked: {
        tone: 'warning',
        title: 'Sesi dihentikan',
        details: 'Sesi Anda dihentikan, misalnya karena password direset atau akses diubah. Silakan login kembali.',
    },
};

/** Reason for a refused refresh; anything unknown reads as an ordinary expired session. */
export function logoutReasonFromErrorCode(errorCode: unknown): LogoutReason {
    return (typeof errorCode === 'string' && REASON_BY_ERROR_CODE[errorCode]) || 'expired';
}

/** errorCode in the body of an axios error, if any. */
export function errorCodeOf(error: unknown): string | undefined {
    const data = (error as { response?: { data?: unknown } } | null)?.response?.data;
    const code = (data as { errorCode?: unknown } | null | undefined)?.errorCode;
    return typeof code === 'string' ? code : undefined;
}

/** The `reason` query value of a login URL, or null when there is none or it is not one of ours. */
export function parseLogoutReason(search: string): LogoutReason | null {
    try {
        const value = new URLSearchParams(search).get('reason');
        return value && value in LOGOUT_NOTICES ? (value as LogoutReason) : null;
    } catch {
        return null;
    }
}

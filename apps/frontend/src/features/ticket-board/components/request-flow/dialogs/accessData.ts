import { addDays, format, parseISO } from 'date-fns';
import { MAX12_KINDS, MAX_DAYS, type EformKind } from '@/features/client/components/create-request/eformRules';

/** The access data IT records when it gives an e-form access, shared by every dialog that asks for it. */
export type FulfillMode = 'CREDENTIALS' | 'NO_CREDENTIALS';
export interface AccessData { mode: FulfillMode; server: string; username: string; password: string; passwordKept: boolean }

export const NOTE_MIN = 10;
export const PASSWORD_KEPT_LABEL = 'Password lama tetap berlaku';
/** Access IT activates in place, with no username and password to hand over. */
const NO_CREDENTIAL_KINDS = ['SYNOLOGY_NAS', 'WEBSITE'];

export const isVpn = (formType: string): boolean => formType === 'VPN';
/** Kinds whose username and password ICT fills in on "Berikan akses"; only a VPN's are printed on the document (Q22). */
export const asksCredentials = (formType: string): boolean => isVpn(formType) || formType === 'EMAIL';
export const givesNoCredentials = (formType: string): boolean => NO_CREDENTIAL_KINDS.includes(formType);

export const emptyAccessData = (formType: string): AccessData => ({
    mode: givesNoCredentials(formType) ? 'NO_CREDENTIALS' : 'CREDENTIALS', server: '', username: '', password: '', passwordKept: false,
});

/** What was given before, put into the fields that are still empty: it may arrive after ICT started typing. */
export const withPrevious = (now: AccessData, previous: Partial<AccessData>): AccessData => ({
    ...now,
    server: now.server || (previous.server ?? ''),
    username: now.username || (previous.username ?? ''),
    ...(now.password || now.passwordKept ? {} : { password: previous.password ?? '', passwordKept: Boolean(previous.passwordKept) }),
});

/** Which end dates an access may get, as the server checks them (`assertAccessEnd`); `open` = it may have none. */
export function accessEndRules(formType: string, startDate = ''): { min: string; max?: string; open: boolean } {
    const limited = MAX12_KINDS.includes(formType as EformKind);
    // The server's day is WIB.
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    return {
        min: startDate > today ? startDate : today,
        max: limited && startDate ? format(addDays(parseISO(startDate), MAX_DAYS), 'yyyy-MM-dd') : undefined,
        open: !limited,
    };
}

/** The first thing still to fill in, or null. The server applies the same rules (`access-data.ts`). */
export function accessMissing(formType: string, data: AccessData, note: string, endDate: string): string | null {
    if (data.mode === 'NO_CREDENTIALS') return note.trim().length >= NOTE_MIN ? null : `Isi catatan minimal ${NOTE_MIN} karakter`;
    if (isVpn(formType) && !data.server.trim()) return 'Isi IP Server';
    if (!data.username.trim()) return 'Isi Username';
    if (!data.password && !data.passwordKept) return isVpn(formType) ? `Isi Password atau centang "${PASSWORD_KEPT_LABEL}"` : 'Isi Password';
    if (isVpn(formType) && !endDate) return 'Isi tanggal berakhir akses';
    return null;
}

/** The access part of the fulfil call. A kept password is never sent along with a typed one. */
export function accessPayload(data: AccessData): Record<string, unknown> {
    if (data.mode === 'NO_CREDENTIALS') return { mode: data.mode };
    return {
        mode: data.mode,
        username: data.username.trim(),
        ...(data.passwordKept ? { passwordKept: true } : { password: data.password }),
        ...(data.server.trim() ? { server: data.server.trim() } : {}),
    };
}

import { EFormStatus, type EFormRequest } from '../../eform-request/entities/eform-request.entity';
import type { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { GIVEN_END_KEY } from './access-issue';

/**
 * The end date as the signed paper shows it ('' = none), kept in `formData` (jsonb, so no migration) from the first
 * grant on: a grant overwrites `sampaiTanggal` with the date ICT gives. An edit that makes the paper void drops
 * it: the next paper is signed for the date in the answers.
 */
export const SIGNED_END_KEY = 'signedEndDate';
/** Written by every grant and dropped by an edit that voids the paper: without `SIGNED_END_KEY` it marks a grant from before that key. */
const GRANTED_KEY = 'fulfilledWithoutCredentials';

export const PERIOD_REFUSED = {
    longer: (paperEnd: string): string =>
        `Tanggal berakhir melebihi form ber-TTD (${paperEnd.split('-').reverse().join('-')}). Untuk masa akses lebih panjang, pemohon perlu membuat form baru dengan TTD baru.`,
    longerThanAsked: (asked: string): string =>
        `Tanggal berakhir melebihi yang diminta pemohon (${asked.split('-').reverse().join('-')}). Ubah dulu isian permintaannya.`,
    unknown: 'Tanggal berakhir di form ber-TTD belum diketahui. Isi tanggal yang tertulis di form.',
} as const;

type WithFormData = Pick<EFormRequest, 'formData'> & Partial<Pick<EFormRequest, 'status'>>;
/** An access was given: by the mark, or because the request is finished (those moved from the old pages have no mark). */
const wasGranted = (eform: WithFormData): boolean => eform.formData?.[GRANTED_KEY] !== undefined || eform.status === EFormStatus.CONFIRMED;
const day = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 10) : '');

/** End of the access as it stands now (YYYY-MM-DD, '' = none). */
export const currentEndOf = (eform: WithFormData): string => day(eform.formData?.sampaiTanggal);

/** End of the access given before ('' = permanent), also when the answers were edited since; null when none was given. */
export function givenEndOf(eform: WithFormData): string | null {
    const form = eform.formData ?? {};
    if (typeof form[GIVEN_END_KEY] === 'string') return day(form[GIVEN_END_KEY]);
    return wasGranted(eform) ? currentEndOf(eform) : null;
}

/** The end date on the signed paper, or null when an older grant overwrote it and nobody can tell from the data. */
export function signedEndOf(eform: WithFormData): string | null {
    const form = eform.formData ?? {};
    if (typeof form[SIGNED_END_KEY] === 'string') return day(form[SIGNED_END_KEY]);
    return wasGranted(eform) ? null : currentEndOf(eform);
}

/**
 * The end date on one uploaded form. The version's own date wins. Without one, the paper still matches the answers as
 * long as no access was given; after that the answers hold ICT's date, so only the paper itself can tell (null).
 * The same for a chat file that is older than the last edit of the answers.
 */
export function uploadEndOf(eform: WithFormData, upload: Pick<EFormSignedUpload, 'signedEndDate' | 'files'>): string | null {
    if (typeof upload.signedEndDate === 'string') return day(upload.signedEndDate);
    return upload.files?.some((f) => f.sentBeforeEdit) ? null : endOfNewPaper(eform);
}

/** What is known about the end date on a paper that comes in now. */
export const endOfNewPaper = (eform: WithFormData): string | null =>
    wasGranted(eform) ? null : currentEndOf(eform);

/** Owner decision Q21: ICT may shorten the signed period, never extend it. No end date is the longest of all. */
export const isLongerThanSigned = (accessEnd: string, paperEnd: string): boolean =>
    paperEnd !== '' && (accessEnd === '' || accessEnd > paperEnd);

/**
 * Without a signed form the limit is the period the requester asked for (kept like a signed date, so a grant that
 * shortens it does not move the limit).
 */
export const askedEndOf = (eform: WithFormData): string => signedEndOf(eform) ?? currentEndOf(eform);

/** What an edit keeps while the signed paper stays valid: the signed date, or the mark that it is unknown. */
export function signedPeriodMarks(eform: WithFormData): Record<string, unknown> {
    const form = eform.formData ?? {};
    return Object.fromEntries([SIGNED_END_KEY, GRANTED_KEY].filter((key) => form[key] !== undefined).map((key) => [key, form[key]]));
}

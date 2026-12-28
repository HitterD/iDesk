/** Labels of the document revision written when IT gives an access; the wording is what older tickets already carry. */
export const PAPER_GRANT_LABEL = 'Form valid & akses diberikan';
/** Nobody had to sign: the access was given on the system form alone. */
export const SYSTEM_GRANT_LABEL = 'Akses diberikan';
export const APP_GRANT_LABEL = 'TTD IT — akses diberikan';

/** Label of the revision written when someone changes the answers; a scan signed before it no longer matches them. */
export const EDIT_LABEL = 'Isian diubah oleh';

/** Label of the revision written when ICT changes the document number: papers printed before it carry the old one. */
export const NUMBER_LABEL = 'Nomor dokumen diubah';

/** Label of the only version a request from the old pages got when it was moved to a ticket. */
export const BACKFILL_LABEL = 'Dibuat dari data lama';

/** A request that was already finished when it was moved over: that one version is its final document, although stored as GEN. */
export const wasFinalWhenMoved = (revisions: readonly { version: number; label: string }[]): boolean =>
    revisions.some((r) => r.version === 1 && r.label === BACKFILL_LABEL) && !revisions.some((r) => isGrantRevision(r.label));

export const isGrantRevision = (label: string): boolean => [PAPER_GRANT_LABEL, SYSTEM_GRANT_LABEL, APP_GRANT_LABEL].some((grant) => label.startsWith(grant));

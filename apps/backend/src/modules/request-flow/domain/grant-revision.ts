/** Labels of the document revision written when IT gives an access; the wording is what older tickets already carry. */
export const PAPER_GRANT_LABEL = 'Form valid & akses diberikan';
export const APP_GRANT_LABEL = 'TTD IT — akses diberikan';

/** Label of the revision written when someone changes the answers; a scan signed before it no longer matches them. */
export const EDIT_LABEL = 'Isian diubah oleh';

/** Label of the revision written when ICT changes the document number: papers printed before it carry the old one. */
export const NUMBER_LABEL = 'Nomor dokumen diubah';

export const isGrantRevision = (label: string): boolean => label.startsWith(PAPER_GRANT_LABEL) || label.startsWith(APP_GRANT_LABEL);

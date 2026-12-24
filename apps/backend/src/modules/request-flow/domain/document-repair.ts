import { EFormStatus, EFormType, type EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { currentEndOf } from './signed-period';

/** Label of the final version made by "Perbaiki dokumen". Never a grant label: who gave the access, and when, stays. */
export const REPAIR_LABEL = 'Dokumen diperbaiki';

export type RepairRefusal = 'DENIED' | 'NOT_SIGNED_FORM' | 'NOT_FINAL' | 'ENDED';

export const REPAIR_REFUSED: Record<RepairRefusal, string> = {
    DENIED: 'Hanya tim IT yang dapat melakukan ini',
    NOT_SIGNED_FORM: 'Dokumen ini hanya untuk E-Form dengan form ber-TTD',
    NOT_FINAL: 'Dokumen ini belum final. Pakai "Berikan akses".',
    ENDED: 'Masa akses sudah berakhir, jadi dokumennya tidak bisa diperbaiki lagi. Pemohon perlu membuat pengajuan baru.',
};

/**
 * Whether the final document may be corrected now (owner decision Q12): only by ICT, once the document is final, also
 * on a closed ticket, and only while the access has not ended (its last day included). The endpoints and the button on
 * the ticket page both come from here. `today` is the WIB day (YYYY-MM-DD). Null = allowed.
 */
export function repairRefusal(
    eform: Pick<EFormRequest, 'formType' | 'status' | 'formData'>, isIct: boolean, today: string,
): RepairRefusal | null {
    if (!isIct) return 'DENIED';
    if (eform.formType === EFormType.SYNOLOGY_NAS) return 'NOT_SIGNED_FORM';
    if (eform.status !== EFormStatus.CONFIRMED) return 'NOT_FINAL';
    const end = currentEndOf(eform);
    return end && end < today ? 'ENDED' : null;
}

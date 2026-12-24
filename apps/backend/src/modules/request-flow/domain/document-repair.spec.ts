import { EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { REPAIR_LABEL, repairRefusal } from './document-repair';
import { isGrantRevision } from './grant-revision';

const eform = (over: Record<string, unknown> = {}, end = '2027-01-31') => ({ formType: EFormType.VPN, status: EFormStatus.CONFIRMED, formData: { sampaiTanggal: end }, ...over }) as never;

describe('repairRefusal', () => {
    it('only ICT', () => {
        expect(repairRefusal(eform(), true, '2026-12-24')).toBeNull();
        expect(repairRefusal(eform(), false, '2026-12-24')).toBe('DENIED');
    });

    it('only once the document is final', () => {
        for (const status of Object.values(EFormStatus).filter((s) => s !== EFormStatus.CONFIRMED)) expect(repairRefusal(eform({ status }), true, '2026-12-24')).toBe('NOT_FINAL');
    });

    it('through the last day of the access, not after; an access without an end stays open', () => {
        expect(repairRefusal(eform(), true, '2027-01-31')).toBeNull();
        expect(repairRefusal(eform(), true, '2027-02-01')).toBe('ENDED');
        expect(repairRefusal(eform({ formType: EFormType.WEBSITE }, ''), true, '2030-01-01')).toBeNull();
    });

    it('every form with a wet signature, so not Synology NAS', () => {
        for (const formType of [EFormType.WEBSITE, EFormType.NETWORK, EFormType.FLASHDISK, EFormType.EMAIL]) expect(repairRefusal(eform({ formType }), true, '2026-12-24')).toBeNull();
        expect(repairRefusal(eform({ formType: EFormType.SYNOLOGY_NAS }), true, '2026-12-24')).toBe('NOT_SIGNED_FORM');
    });

    it('its version is not mistaken for a grant', () => expect(isGrantRevision(`${REPAIR_LABEL} — RINA`)).toBe(false));
});

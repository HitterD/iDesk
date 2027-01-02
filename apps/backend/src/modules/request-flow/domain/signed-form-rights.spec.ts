import { EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { signedFormRefusal } from './signed-form-rights';

const REQUESTER = { isRequester: true, isIct: false };
const ICT = { isRequester: false, isIct: true };
const NOBODY = { isRequester: false, isIct: false };
const eform = (status: EFormStatus, approvalMode: 'PAPER_UPLOAD' | 'IN_APP' = 'PAPER_UPLOAD', formType = EFormType.VPN) => ({ status, approvalMode, formType });

describe('who may bring in the signed form, and when', () => {
    it.each([EFormStatus.AWAITING_SIGNED_UPLOAD, EFormStatus.PENDING_ICT])('requester and ICT may at %s', (status) => {
        expect(signedFormRefusal(eform(status), REQUESTER)).toBeNull();
        expect(signedFormRefusal(eform(status), ICT)).toBeNull();
        expect(signedFormRefusal(eform(status), NOBODY)).toBe('DENIED');
    });

    it.each([EFormStatus.CONFIRMED, EFormStatus.CANCELLED, EFormStatus.REJECTED])('nobody may at %s: the document is final or the request is over', (status) => {
        expect(signedFormRefusal(eform(status), REQUESTER)).toBe('WRONG_STATE');
        expect(signedFormRefusal(eform(status), ICT)).toBe('WRONG_STATE');
    });

    it.each([EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM, EFormStatus.PENDING_ICT])('a request signed in the app takes a paper form only from ICT (%s)', (status) => {
        expect(signedFormRefusal(eform(status, 'IN_APP'), ICT)).toBeNull();
        expect(signedFormRefusal(eform(status, 'IN_APP'), REQUESTER)).toBe('NOT_SIGNED_FLOW');
    });

    it('Synology NAS never takes one', () => {
        expect(signedFormRefusal(eform(EFormStatus.PENDING_ICT, 'IN_APP', EFormType.SYNOLOGY_NAS), ICT)).toBe('NOT_SIGNED_FLOW');
    });

    it('delegated creator may upload only on PAPER_UPLOAD while open, never on IN_APP or finished requests', () => {
        const creator = { isRequester: false, isIct: false, isDelegatedCreator: true };
        expect(signedFormRefusal(eform(EFormStatus.AWAITING_SIGNED_UPLOAD), creator)).toBeNull();
        expect(signedFormRefusal(eform(EFormStatus.PENDING_ICT), creator)).toBeNull();
        expect(signedFormRefusal(eform(EFormStatus.CONFIRMED), creator)).toBe('WRONG_STATE');
        expect(signedFormRefusal(eform(EFormStatus.CANCELLED), creator)).toBe('WRONG_STATE');
        expect(signedFormRefusal(eform(EFormStatus.PENDING_GM, 'IN_APP'), creator)).toBe('NOT_SIGNED_FLOW');
        expect(signedFormRefusal(eform(EFormStatus.PENDING_ICT, 'IN_APP', EFormType.SYNOLOGY_NAS), creator)).toBe('NOT_SIGNED_FLOW');
    });
});

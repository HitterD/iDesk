import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { needsNoSignedForm, omittedSigners, requiredSigners, routeOfSigners, signerPolicyOf, titleLevel } from './signer-policy';

const BOTH = { manager: true, gm: true };

describe('signer policy (who has to sign follows the requester level)', () => {
    it.each([
        'GENERAL MANAGER', 'General Manager', 'GM', 'GM Operasional', 'General Manager - Supply Chain', 'Supply Chain General Manager', 'Senior General Manager', 'General Manager Financial Management',
        'Direktur', 'Direktur Utama', 'Presiden Direktur', 'Managing Director', 'Director of Operation', 'BOD', 'Board of Directors', 'Komisaris', 'CEO', 'Chief Executive Officer',
    ])('%s is GM or above', (title) => expect(titleLevel(title)).toBe('GM_AND_ABOVE'));

    it.each([
        'Manager', 'MANAGER', 'Financial Manager', 'FINANCIAL MANAGER', 'Plant Manager', 'Senior Manager', 'Manager Produksi', 'Manajer Keuangan', 'Manager - Financial Management', 'HC Services Manager', 'General Affairs Manager',
    ])('%s is a manager', (title) => expect(titleLevel(title)).toBe('MANAGER'));

    it.each([
        null, undefined, '', '   ', 'Staff', 'Supervisor', 'Kepala Departemen', 'General Affairs',
        // The word comes from the department, not from the job.
        'FINANCIAL MANAGEMENT', 'STAFF FINANCIAL MANAGEMENT', 'Financial Management - Operation & Finance', 'General Management', 'Management Trainee',
        'Assistant Manager', 'ASST MANAGER', 'Asst. Manager', 'ASST.MANAGER', 'Asisten Manajer', 'Deputy Manager', 'Vice Manager', 'Wakil Manajer', 'PJS Manager', 'Junior Manager', 'Assistant Financial Manager', 'Assistant Manager Produksi',
        'SECRETARY TO MANAGER', 'Manager Secretary', 'Sekretaris Manager', 'Staff Manager', 'Admin Manager', 'Project Manager', 'Shift Manager', 'Manajer Umum',
        'Assistant General Manager', 'Asst. General Manager', 'Deputy General Manager', 'Deputy GM', 'Vice General Manager', 'Wakil Direktur', 'Vice President Director', 'PJS General Manager', 'Plt. Direktur',
        'Sekretaris Direktur', 'GM Secretary', 'Assistant to General Manager', 'Staff General Manager', 'BOD Secretary', 'GM Office', 'Driver Direktur', 'Director Assistant',
        // Titles from HRIS and their like: helpers and staff around the job.
        'BOD HELPER', 'MANAGER TESTING', 'GM HELPER', 'GENERAL MANAGER HELPER', 'HELPER GENERAL MANAGER', 'DIRECTOR AIDE', 'DIRECTOR SECURITY', 'BOD PROTOCOL', 'MANAGER HELPER', 'HELPER MANAGER', 'Manager Assistent',
        'BOD Operation', 'CEO Office', 'Direktur Ajudan', 'Director Test', 'Manager Xyz', 'Pengemudi Manager', 'Quality Control Staff Manager',
        'General Manager / Manager', 'Manager Direksi', 'GMP Officer', 'Art Director', 'Direktorat Keuangan',
    ])('%s keeps the default: both signers', (title) => expect(titleLevel(title)).toBe('OTHER'));

    it('trusts the job title only on an account with a NIK: others can type their own', () => {
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'GENERAL MANAGER' })).toBe('OPTIONAL');
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'FINANCIAL MANAGER' })).toBe('GM_ONLY');
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'ASSISTANT MANAGER' })).toBe('STANDARD');
        for (const employeeId of [null, undefined, '', '  ']) {
            for (const jobTitle of ['GENERAL MANAGER', 'MANAGER']) expect(signerPolicyOf({ employeeId, jobTitle })).toBe('STANDARD');
        }
        expect(signerPolicyOf(null)).toBe('STANDARD');
    });

    it('the admin choice always wins over the title, up and down', () => {
        expect(signerPolicyOf({ jobTitle: '', eformSignerMode: 'OPTIONAL' })).toBe('OPTIONAL');
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'DIREKTUR', eformSignerMode: 'GM_ONLY' })).toBe('GM_ONLY');
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'GENERAL MANAGER', eformSignerMode: 'STANDARD' })).toBe('STANDARD');
        expect(signerPolicyOf({ employeeId: '10001', jobTitle: 'STAFF', eformSignerMode: 'AUTO' })).toBe('STANDARD');
    });

    it('leaving Atasan out is for VPN only', () => {
        expect(requiredSigners('GM_ONLY', EFormType.VPN)).toEqual({ manager: false, gm: true });
        for (const type of [EFormType.WEBSITE, EFormType.NETWORK, EFormType.FLASHDISK, EFormType.EMAIL]) {
            expect(requiredSigners('GM_ONLY', type)).toEqual(BOTH);
            expect(requiredSigners('STANDARD', type)).toEqual(BOTH);
            expect(requiredSigners('OPTIONAL', type)).toEqual({ manager: false, gm: false });
        }
        expect(requiredSigners('STANDARD', EFormType.VPN)).toEqual(BOTH);
    });

    it('the route follows who was named', () => {
        expect([routeOfSigners({ manager: 1, gm: 1 }), routeOfSigners({ manager: null, gm: 1 }), routeOfSigners({ manager: 1, gm: null }), routeOfSigners({ manager: null, gm: null })])
            .toEqual(['MANAGER_GM', 'MANAGER_GM', 'MANAGER', 'NONE']);
    });

    it('a signer is only "left out" on requests filed under this rule; older ones keep their empty column', () => {
        expect(omittedSigners({ managerId: null, managerName: null, gmId: null, gmName: null })).toEqual([]);
        expect(needsNoSignedForm({})).toBe(false);
        expect(omittedSigners({ signerPolicy: 'GM_ONLY', gmName: 'SARI' })).toEqual(['MANAGER']);
        expect(needsNoSignedForm({ signerPolicy: 'OPTIONAL', managerName: 'BUDI' })).toBe(false);
        expect(needsNoSignedForm({ signerPolicy: 'OPTIONAL' })).toBe(true);
    });
});

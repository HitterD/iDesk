import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { needsNoSignedForm, omittedSigners, requiredSigners, routeOfSigners, signerPolicyOf, titleLevel } from './signer-policy';

const BOTH = { manager: true, gm: true };

describe('signer policy (who has to sign follows the requester level)', () => {
    it.each([
        'GENERAL MANAGER', 'General Manager', 'GM', 'G.M.', 'GM Operasional', 'GM Sales & Marketing', 'General Manager - Supply Chain', 'Supply Chain General Manager', 'Senior General Manager', 'General Manager Financial Management',
        'OPERATIONAL GM', 'STRATEGY & OPERATIONAL EXCELLENCE GENERAL MANAGER', 'Coffee  Shop   General  Manager', 'general manager (head office)', 'GENERAL MGR', 'Legal/Compliance GM', 'General Manajer Produksi',
        'Direktur', 'Direktur Utama', 'Direktur Keuangan', 'Presiden Direktur', 'PRESIDENT DIRECTOR', 'Managing Director', 'Director of Operation', 'FINANCE DIRECTOR', 'Sales & Export Director', 'R&D DIRECTOR',
        'BOD', 'Board of Directors', 'Komisaris', 'Komisaris Utama', 'Presiden Komisaris', 'CEO', 'CFO', 'COO', 'Chief Executive Officer',
    ])('%s is GM or above', (title) => expect(titleLevel(title)).toBe('GM_AND_ABOVE'));

    it.each([
        'Manager', 'MANAGER', 'MGR', 'Mgr.', 'Financial Manager', 'FINANCIAL MANAGER', 'FINANCE MGR', 'Plant Manager', 'Senior Manager', 'HC Services Manager', 'General Affairs Manager',
        'PROJECT MANAGEMENT OFFICE MANAGER', 'OFFICE MANAGER', 'Project Manager', 'Shift Manager', 'SECURITY MANAGER', 'Key Account Manager', 'Head Office Manager', 'Coffee Roasting Manager', 'Sales Administration Manager',
        'S&PM MANAGER', 'R & D Manager', 'Quality Control/Assurance Manager', 'Export-Import Manager', 'project  management   office  manager', 'Brand Manager (Kapal Api)', 'Warehouse Manager (SJA 1)', 'Plant Manager SJA 2',
        'Manager Produksi', 'Manajer Keuangan', 'Manager - Financial Management', 'Manager (Finance & Tax)', 'Manajer Produksi', 'Produksi Manajer', 'Manager Finance, Tax, Accounting',
        // Two levels in one title: the lower one counts.
        'General Manager / Manager',
    ])('%s is a manager', (title) => expect(titleLevel(title)).toBe('MANAGER'));

    it.each([
        null, undefined, '', '   ', 'Staff', 'Supervisor', 'Kepala Departemen', 'General Affairs',
        // The word comes from the department, not from the job.
        'MANAGEMENT', 'FINANCIAL MANAGEMENT', 'PROJECT MANAGEMENT OFFICE', 'STAFF FINANCIAL MANAGEMENT', 'Financial Management - Operation & Finance', 'General Management', 'Management Trainee', 'GMP Officer', 'Direktorat Keuangan',
        // A lower level.
        'Assistant Manager', 'ASST MANAGER', 'Asst. Manager', 'ASST.MANAGER', 'ASS. MANAGER', 'Asst Mgr', 'Asisten Manajer', 'ASSISTANT PROJECT MANAGEMENT OFFICE MANAGER', 'Assistant Financial Manager', 'Assistant Manager Produksi', 'Manager Assistent',
        'Office Manager (Assistant)', 'Deputy Manager', 'Vice Manager', 'Wakil Manajer', 'Sub Manager', 'PJS Manager', 'Junior Manager', 'Jr. Manager', 'Trainee Manager', 'Manager Trainee', 'Supervisor / Manager',
        'Assistant General Manager', 'Asst. General Manager', 'Deputy General Manager', 'Deputy GM', 'Vice General Manager', 'Wakil Direktur', 'Vice President Director', 'PJS General Manager', 'Plt. Direktur', 'Deputy Finance Director',
        // Someone working for the manager, GM or director.
        'SECRETARY TO MANAGER', 'Manager Secretary', 'Sekretaris Manager', 'Staff Manager', 'Quality Control Staff Manager', 'Admin Manager', 'PA to General Manager', 'PA Direktur', 'Office of the Director', 'Staff of GM',
        'Sekretaris Direktur', 'GM Secretary', 'Assistant to General Manager', 'OPERATIONAL GM ASSISTANT', 'Staff General Manager', 'BOD Secretary', 'GM Office', 'Driver Direktur', 'Pengemudi Manager', 'Ajudan Direktur', 'Director Assistant',
        // Titles from HRIS and their like.
        'BOD HELPER', 'MANAGER TESTING', 'TESTING MANAGER', 'GM HELPER', 'GENERAL MANAGER HELPER', 'HELPER GENERAL MANAGER', 'DIRECTOR AIDE', 'DIRECTOR SECURITY', 'BOD PROTOCOL', 'MANAGER HELPER', 'HELPER MANAGER',
        'BOD Operation', 'CEO Office', 'Direktur Ajudan', 'Director Test',
        // Not a level we can be sure of.
        'Manager Xyz', 'Manajer Umum', 'Manager Direksi', 'Art Director', 'Creative Director',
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

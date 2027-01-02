import { EFormType } from '../../eform-request/entities/eform-request.entity';
import {
    isVpn2027, needsNoSignedForm, omittedSigners, requiredSigners, routeOfSigners, signerPolicyOf, titleLevel, unknownFieldsOf, VPN_2027_RULE_VERSION,
} from './signer-policy';

const BOTH = { manager: true, gm: true };

describe('signer policy (who has to sign follows the requester level)', () => {
    it.each([
        'GENERAL MANAGER', 'General Manager', 'GM', 'G.M.', 'GM Operasional', 'GM Sales & Marketing', 'General Manager - Supply Chain', 'Supply Chain General Manager', 'Senior General Manager', 'General Manager Financial Management',
        // Real titles (owner, 2026-12-30).
        'STRATEGY & OPERATIONAL EXCELLENCE GENERAL MANAGER', 'DAFT GENERAL MANAGER', 'FINANCE & ADMIN GM', 'Admin & Finance General Manager', 'GM Finance dan Admin',
        'OPERATIONAL GM', 'supply   chain  general   manager', 'general manager (Jakarta)', 'GENERAL MGR', 'Legal/Tax GM', 'Senior GM Produksi', 'Executive Director', 'General Manajer Produksi',
        'Direktur', 'Direktur Utama', 'Direktur Keuangan', 'Presiden Direktur', 'PRESIDENT DIRECTOR', 'Managing Director', 'Director of Operation', 'FINANCE DIRECTOR', 'Sales & Export Director', 'R&D DIRECTOR',
        'GM ICT', 'General Manager Plant', 'Direktur Operasional',
        'BOD', 'Board of Directors', 'Komisaris', 'Komisaris Utama', 'Presiden Komisaris', 'CEO', 'CFO', 'COO', 'Chief Executive Officer',
    ])('%s is GM or above', (title) => expect(titleLevel(title)).toBe('GM_AND_ABOVE'));

    it.each([
        'Manager', 'MANAGER', 'MGR', 'Mgr.', 'Financial Manager', 'FINANCIAL MANAGER', 'FINANCE MGR', 'Plant Manager', 'Senior Manager', 'HC Services Manager', 'General Affairs Manager',
        'PROJECT MANAGEMENT OFFICE MANAGER', 'FTA MANAGER', 'FINANCE & ADMIN MANAGER', 'OFFICE MANAGER', 'Project Manager', 'Shift Manager', 'SECURITY MANAGER', 'Key Account Manager', 'Head Office Manager', 'Coffee Roasting Manager', 'Sales Administration Manager',
        'S&PM MANAGER', 'R & D Manager', 'Quality Control/Assurance Manager', 'Export-Import Manager', 'project  management   office  manager', 'Brand Manager (Kapal Api)', 'Warehouse Manager (SJA 1)', 'Plant Manager SJA 2', 'PRODUCTION MANAGER - 3 IN 1', 'PRODUCTION MANAGER - R&G', 'Coffee Shop Manager',
        'Manager Produksi', 'Mgr. Finance', 'Manajer Keuangan', 'Manager - Financial Management', 'Manager (Finance & Tax)', 'Manajer Produksi', 'Produksi Manajer', 'Manager Finance, Tax, Accounting',
        // Kadep, Kadiv and their equivalents (owner, 2027-01-01): treated like Manager for VPN.
        'Kadep', 'Kadep ICT', 'Kadep Produksi', 'KADEP FINANCE', 'Kepala Departemen', 'Kepala Departemen Produksi', 'Kepala Departemen ICT', 'Kepala Dept. Warehouse',
        'Department Head', 'Department Head GA', 'Dept Head Warehouse', 'Dept. Head Produksi', 'Head of Department ICT', 'Head of Dept Finance',
        'Kadiv', 'Kadiv ICT', 'KADIV OPERASIONAL', 'Kepala Divisi', 'Kepala Divisi Operasional', 'Kepala Divisi Produksi', 'Kepala Div. Logistics',
        'Division Head', 'Division Head ICT', 'Div Head Finance', 'Div. Head Supply Chain', 'Head of Division Operations', 'Head of Div Sales',
        'Kadep & Manager Produksi', 'Finance & Admin Kadep', 'GM / Kadiv Operasional',
        // Two levels in one title: the lower one counts.
        'General Manager / Manager',
    ])('%s is a manager', (title) => expect(titleLevel(title)).toBe('MANAGER'));

    it.each([
        null, undefined, '', '   ', 'Staff', 'Supervisor', 'General Affairs', 'Section Head', 'Head of ICT', 'Head of Section QC',
        // False-positive guards for Kadep / Kadiv equivalents.
        'Notulis Kadep', 'Notulis Kadiv', 'Notulis Kepala Departemen', 'Notulis Manager', 'Kadep (Notulis)',
        'Pembantu Kadiv', 'Pembantu Kadep', 'Pembantu Kepala Divisi', 'Pembantu GM',
        'Staf Kadiv', 'Staff Kadep', 'Staf Kadep Produksi',
        'Asisten Kadep', 'Asisten Kadiv', 'Assistant Kadep', 'Assistant Department Head',
        'Wakil Kadep', 'Wakil Kadiv', 'Koordinator Kadep', 'Koordinator Kadiv', 'Coordinator Division Head',
        'Foo Kadep', 'Bar Kadiv', 'Tukang Ketik Kadep', 'Project Kadiv', 'Penghubung Kadep',
        'Sekretaris Kadiv', 'Sekretaris Kadep', 'Admin Kadep', 'Admin Kadiv', 'ADMIN & KADEP', 'Asst. Kadep', 'Asisten Kepala Departemen',
        'Wakil Kepala Divisi', 'Deputy Division Head', 'Deputy Department Head', 'Dep. Head Warehouse', 'PJS Kadiv', 'Plt. Department Head',
        'Staff of Kadep', 'Staff of Division Head', 'Office of Dept Head', 'Assistant to Kepala Divisi', 'Driver Kadiv',
        'Kadep Testing', 'Kadiv Xyz', 'Kepala Divisi FooBar', 'Kepala Departemen FooBar', 'Department Head FooBar',
        // The word comes from the department, not from the job.
        'MANAGEMENT', 'FINANCIAL MANAGEMENT', 'PROJECT MANAGEMENT OFFICE', 'STAFF FINANCIAL MANAGEMENT', 'Financial Management - Operation & Finance', 'General Management', 'Management Trainee', 'GMP Officer', 'Direktorat Keuangan',
        // A lower level.
        'Assistant Manager', 'ASST MANAGER', 'Asst. Manager', 'ASST.MANAGER', 'ASS. MANAGER', 'Asst Mgr', 'Asisten Manajer', 'ASSISTANT PROJECT MANAGEMENT OFFICE MANAGER', 'Assistant Financial Manager', 'Assistant Manager Produksi', 'Manager Assistent',
        'Office Manager (Assistant)', 'Deputy Manager', 'Vice Manager', 'Wakil Manajer', 'Sub Manager', 'PJS Manager', 'Junior Manager', 'Jr. Manager', 'Trainee Manager', 'Manager Trainee', 'Supervisor / Manager',
        'Assistant General Manager', 'Asst. General Manager', 'Deputy General Manager', 'Deputy GM', 'Vice General Manager', 'Wakil Direktur', 'Vice President Director', 'PJS General Manager', 'Plt. Direktur', 'Deputy Finance Director',
        // Someone working for the manager, GM or director.
        'SECRETARY TO MANAGER', 'Manager Secretary', 'Sekretaris Manager', 'Staff Manager', 'Quality Control Staff Manager', 'Admin Manager', 'PA to General Manager', 'PA Direktur', 'Office of the Director', 'Staff of GM',
        'Sekretaris Direktur', 'GM Secretary', 'Assistant to General Manager', 'OPERATIONAL GM ASSISTANT', 'Staff General Manager', 'BOD Secretary', 'GM Office', 'Driver Direktur', 'Pengemudi Manager', 'Ajudan Direktur', 'Director Assistant',
        // The same, shortened or in other words: in front of a GM or director only a known field may stand.
        'SEKR. DIREKTUR', 'SEC. DIREKTUR', 'SECR. GM', 'SEKPRI DIREKTUR', 'Direktur (Sekr.)', 'OFFICE BOY DIREKTUR', 'OB DIREKTUR', 'KURIR DIREKTUR', 'MESSENGER GM', 'PENGAWAL DIREKTUR', 'SECURITY DIREKTUR',
        'RESEPSIONIS DIREKTUR', 'KANTOR DIREKTUR UTAMA', 'OFFICE OF FINANCE DIRECTOR', 'OFFICE DIREKTUR', 'TIM DIREKTUR', 'ADM. DIREKTUR', 'ADMINISTRASI GM', 'ACT. GM', 'INTERIM GM', 'DPTY GM', 'VP DIRECTOR', 'ASSOC. DIRECTOR',
        'PEJABAT SEMENTARA GM', 'ASSIT GENERAL MANAGER', 'Direktur (Tamu)', 'Tukang Kebun Direktur', 'Coffee Shop General Manager',
        'ADMIN GM', 'ADMIN & GM', 'STAFF & ADMIN GM', 'SECURITY & ADMIN DIREKTUR', 'SEKRE GM', 'SPRI DIREKTUR', 'SPRI MANAGER', 'SEKRE MANAGER', 'DRIVER MANAGER', 'AJUDAN MANAGER', 'PROTOCOL MANAGER', 'DAFT AREA ASST MANAGER',
        'SEKR. MANAGER', 'SEC. MANAGER', 'SECR. MANAGER', 'SEKPRI MANAGER', 'OFFICE BOY MANAGER', 'OB MANAGER', 'KURIR MANAGER', 'MESSENGER MANAGER', 'PENGAWAL MANAGER', 'RESEPSIONIS MANAGER', 'OFFICE OF FINANCE MANAGER', 'TIM MANAGER',
        'ADM. MANAGER', 'ADMINISTRASI MANAGER', 'ACT. MANAGER', 'INTERIM MANAGER', 'DPTY MANAGER', 'ASSOC. MANAGER', 'PEJABAT SEMENTARA MANAGER', 'ASSIT MANAGER', 'Manager (Sekr.)',
        // Titles from HRIS and their like.
        'BOD HELPER', 'MANAGER TESTING', 'TESTING MANAGER', 'GM HELPER', 'GENERAL MANAGER HELPER', 'HELPER GENERAL MANAGER', 'DIRECTOR AIDE', 'DIRECTOR SECURITY', 'BOD PROTOCOL', 'MANAGER HELPER', 'HELPER MANAGER',
        'BOD Operation', 'CEO Office', 'Direktur Ajudan', 'Director Test',
        // Not a level we can be sure of.
        'Manager Xyz', 'Manajer Umum', 'Manager Direksi', 'Art Director', 'Creative Director',
    ])('%s keeps the default: both signers', (title) => expect(titleLevel(title)).toBe('OTHER'));

    it('names the words that keep a GM or director from being recognised, and only then', () => {
        expect(unknownFieldsOf('Coffee Shop General Manager')).toEqual(['COFFEE', 'SHOP']);
        expect(unknownFieldsOf('KANGAROO FINANCE DIRECTOR')).toEqual(['KANGAROO']);
        for (const title of ['FINANCE DIRECTOR', 'SEKR. DIREKTUR', 'COFFEE SHOP MANAGER', 'STAFF', '', null]) expect(unknownFieldsOf(title)).toEqual([]);
    });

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

    it('VPN_2027 requires Kadep or Kadiv plus GM for STANDARD, GM only for GM_ONLY, none for OPTIONAL', () => {
        expect(VPN_2027_RULE_VERSION).toBe('VPN_2027');
        expect(isVpn2027({ signerRuleVersion: 'VPN_2027' })).toBe(true);
        expect(isVpn2027({ signerRuleVersion: null })).toBe(false);
        expect(isVpn2027({})).toBe(false);

        expect(requiredSigners('STANDARD', EFormType.VPN, VPN_2027_RULE_VERSION)).toEqual({
            manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: true,
        });
        expect(requiredSigners('GM_ONLY', EFormType.VPN, VPN_2027_RULE_VERSION)).toEqual({
            manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: false,
        });
        expect(requiredSigners('OPTIONAL', EFormType.VPN, VPN_2027_RULE_VERSION)).toEqual({
            manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false,
        });
        // Non-VPN ignores VPN_2027 rules even if accidentally passed.
        expect(requiredSigners('GM_ONLY', EFormType.WEBSITE, VPN_2027_RULE_VERSION)).toEqual(BOTH);
        // routeOfSigners counts kadiv alone or with gm.
        expect(routeOfSigners({ manager: null, kadiv: 1, gm: 1 })).toBe('MANAGER_GM');
        expect(routeOfSigners({ manager: null, kadiv: 1, gm: null })).toBe('MANAGER');
        expect(routeOfSigners({ manager: null, kadiv: null, gm: null })).toBe('NONE');
        // needsNoSignedForm on VPN_2027 treats kadiv as a named signer.
        expect(needsNoSignedForm({ signerRuleVersion: VPN_2027_RULE_VERSION, signerPolicy: 'OPTIONAL', kadivName: 'Raka' })).toBe(false);
        expect(needsNoSignedForm({ signerRuleVersion: VPN_2027_RULE_VERSION, signerPolicy: 'OPTIONAL', kadivId: 'k-1' })).toBe(false);
        expect(needsNoSignedForm({ signerRuleVersion: VPN_2027_RULE_VERSION, signerPolicy: 'OPTIONAL' })).toBe(true);
    });
});

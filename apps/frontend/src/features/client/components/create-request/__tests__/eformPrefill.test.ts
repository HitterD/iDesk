import { describe, expect, it } from 'vitest';
import { renewalPrefill, type EformPrefillSource } from '../eformPrefill';

describe('perpanjangan E-Form', () => {
    const base = { startDate: '2026-11-01', endDate: '2026-12-15' };
    const renew = (eform: EformPrefillSource) => renewalPrefill({ ticketId: 'ticket', eform, managerId: 'manager' }, '2026-12-04', 'IT');

    it.each([
        ['VPN', { kebutuhanAkses: 'Remote PC Kantor' }, { need: 'REMOTE' }],
        ['WEBSITE', { requestedWebsites: 'a.test, b.test' }, { websites: 'a.test, b.test' }],
        ['NETWORK', { networkPurpose: 'Lab' }, { net: 'Lab' }],
        ['FLASHDISK', { hostname: 'WS-1', accessLevel: 'READ_WRITE', flashdiskInfo: 'USB 1' }, { host: 'WS-1', usb: 'RW', fdInfo: 'USB 1' }],
        ['EMAIL', { proposedEmail: 'qc.lab', accountType: 'SHARING' }, { email: 'qc.lab', emailType: 'SHARING' }],
    ] as const)('menyalin isian %s dengan periode dan tanda tangan baru', (formType, fields, expected) => {
        expect(renew({ ...base, formType, fields: { ...fields, alasan: 'Uji' } })).toMatchObject({
            ...expected, reason: 'Uji', from: base.endDate, to: '', managerId: 'manager', terms: false, signature: null,
        });
    });

    it('menyalin pilihan NAS, hak akses, akun dan lampiran', () => {
        expect(renew({ ...base, formType: 'SYNOLOGY_NAS', fields: { synologyAccountStatus: 'EXISTING_ACCOUNT', synologyAccountName: 'qc' }, answers: {
            department: 'QC', screenshots: ['/uploads/nas.png'], selectedNasServers: ['JKT'],
            nasSelections: [{ nasId: 'JKT', folderPath: '/QC', accessLevel: 'READ_WRITE' }],
        } })).toMatchObject({ dept: 'QC', acct: 'EXISTING', acctName: 'qc', servers: ['JKT'], folders: [{ srv: 'JKT', path: '/QC', rw: 'RW' }], shotUrls: ['/uploads/nas.png'] });
    });
});

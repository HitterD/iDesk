import { describe, expect, it } from 'vitest';
import {
    addNasFolder, approverProblem, durationDays, emptyApprover, efMissing, emailLocalPart, emptyEform,
    isVpn2027Form, periodPresets, presetDates, requiredSigners, sanitizeEformDraft, toEformPayload, toPreviewPdfPayload,
    type EformForm,
} from '../eformRules';

const BOSS = { userId: 'u-boss', name: 'Budi Santoso', jobTitle: 'Kepala QC', manual: false };
const GM = { userId: 'u-gm', name: 'Sari Dewi', jobTitle: 'GM', manual: false };
const form = (over: Partial<EformForm> = {}): EformForm => ({ ...emptyEform('VPN', '2026-11-23'), need: 'NETWORK', reason: 'WFH', terms: true, signature: 'data:image/png;base64,AAAA', manager: BOSS, gm: GM, ...over });

describe('emailLocalPart', () => {
    it('forces lowercase letters, digits, dot, dash and underscore', () => {
        expect(emailLocalPart('Budi Santoso!@x')).toBe('budisantosox');
        expect(emailLocalPart('Budi.Santoso-1_a')).toBe('budi.santoso-1_a');
    });
});

describe('periodPresets and presetDates', () => {
    it('flashdisk also offers one day and one week; permanent kinds end with Permanen, others with +12 bln', () => {
        expect(periodPresets('FLASHDISK').map(([label]) => label)).toEqual(['+1 hari', '+1 minggu', '+1 bln', '+3 bln', '+6 bln', '+12 bln']);
        expect(periodPresets('VPN').map(([label]) => label)).toEqual(['+1 bln', '+3 bln', '+6 bln', '+12 bln']);
        expect(periodPresets('WEBSITE').map(([label]) => label).at(-1)).toBe('Permanen');
    });

    it('a preset gives an end date counted from the start; permanent gives none', () => {
        expect(presetDates('2026-11-23', 'm1')).toBe('2026-12-23');
        expect(presetDates('2026-11-23', 'm12')).toBe('2027-11-23');
        expect(presetDates('2026-11-23', 'd7')).toBe('2026-11-30');
        expect(presetDates('2026-11-23', 'perm')).toBeNull();
    });

    it('counts the days of a period', () => {
        expect(durationDays('2026-11-23', '2026-12-23')).toBe(30);
        expect(durationDays('2026-11-23', '2026-11-20')).toBe(-3);
    });
});

describe('efMissing', () => {
    it('a complete VPN request passes', () => {
        expect(efMissing(form({ to: '2027-01-01' }))).toBe('');
    });

    it.each([
        [{ kind: 'VPN', need: '' }, 'Pilih kebutuhan VPN'],
        [{ kind: 'WEBSITE', websites: ' ' }, 'Isi website yang diminta'],
        [{ kind: 'NETWORK', net: '' }, 'Isi tujuan jaringan'],
        [{ kind: 'FLASHDISK', host: '' }, 'Isi hostname PC'],
        [{ kind: 'EMAIL', email: '' }, 'Isi usulan alamat email'],
        [{ manager: emptyApprover() }, 'Pilih atasan (atau isi nama dan jabatannya)'],
        [{ kind: 'SYNOLOGY_NAS', folders: [], shotUrls: [] }, 'Tambahkan minimal satu folder atau screenshot'],
        [{ kind: 'SYNOLOGY_NAS', acct: 'EXISTING', acctName: '', folders: [{ srv: 'NAS1', path: '/QC', rw: 'RO' }] }, 'Isi nama akun Synology'],
    ] as const)('names what is missing: %j', (over, message) => {
        expect(efMissing(form({ to: '2027-01-01', ...over } as Partial<EformForm>))).toBe(message);
    });

    it('VPN, Network and Flashdisk need an end date and at most 12 months; the end cannot be before the start', () => {
        expect(efMissing(form({ to: '' }))).toBe('Isi tanggal selesai');
        expect(efMissing(form({ to: '2026-11-20' }))).toBe('Tanggal selesai sebelum mulai');
        expect(efMissing(form({ to: '2027-12-23' }))).toBe('Maksimal 12 bulan');
        expect(efMissing(form({ to: '2027-11-24' }))).toBe('');
    });

    it('Email, Website and NAS may be permanent', () => {
        expect(efMissing(form({ kind: 'EMAIL', email: 'budi.santoso', to: '' }))).toBe('');
        expect(efMissing(form({ kind: 'WEBSITE', websites: 'a.com', to: '' }))).toBe('');
    });

    it('the purpose and terms are always needed, and signature is required when using legacy app approval or NAS', () => {
        expect(efMissing(form({ to: '2027-01-01', reason: ' ' }))).toBe('Isi keperluan');
        expect(efMissing(form({ to: '2027-01-01', terms: false }))).toBe('Setujui syarat penggunaan');
        expect(efMissing(form({ to: '2027-01-01', signature: null }))).toBe('');
        expect(efMissing(form({ to: '2027-01-01', useAppApproval: true, signature: null }))).toBe('Tanda tangan dulu');
    });
});

describe('approverProblem', () => {
    const base = { kind: 'VPN' as const, manager: BOSS, gm: GM };
    it('passes with two different registered or typed signers', () => {
        expect(approverProblem(base, 'Leony', 'u-me')).toBe('');
        expect(approverProblem({ ...base, gm: { name: 'Pak Hendra', jobTitle: 'Direktur', manual: true } }, 'Leony', 'u-me')).toBe('');
    });
    it('needs both slots, with a name and a job title when typed', () => {
        expect(approverProblem({ ...base, manager: emptyApprover() }, 'Leony')).toMatch(/^Pilih atasan/);
        expect(approverProblem({ ...base, gm: { name: 'Pak Hendra', jobTitle: '', manual: true } }, 'Leony')).toBe('GM: jabatan minimal 2 huruf');
        expect(approverProblem({ ...base, gm: { name: 'P', jobTitle: 'Direktur', manual: true } }, 'Leony')).toBe('GM: nama lengkap minimal 2 huruf');
        expect(approverProblem({ ...base, gm: { name: 'Pak Hendra', jobTitle: ' X ', manual: true } }, 'Leony')).toBe('GM: jabatan minimal 2 huruf');
        expect(approverProblem({ ...base, gm: emptyApprover() }, 'Leony')).toMatch(/^Pilih gm/);
        expect(approverProblem({ kind: 'EMAIL', manager: BOSS, gm: emptyApprover() }, 'Leony')).toMatch(/^Pilih atasan tidak langsung/);
    });
    it('refuses the requester (by id or typed name) and the same person twice', () => {
        expect(approverProblem(base, 'Leony', 'u-boss')).toBe('Atasan tidak boleh diri sendiri');
        expect(approverProblem({ ...base, gm: { name: ' leony ', jobTitle: 'Staf QC', manual: true } }, 'Leony', 'u-me')).toBe('GM tidak boleh diri sendiri');
        expect(approverProblem({ ...base, gm: BOSS }, 'Leony', 'u-me')).toBe('Atasan dan GM harus orang yang berbeda');
    });
    it('asks only for the signers the requester level needs, but checks every one that is named', () => {
        const empty = { kind: 'VPN' as const, manager: emptyApprover(), gm: emptyApprover() };
        expect(approverProblem({ ...empty, gm: GM }, 'Leony', 'u-me', 'GM_ONLY')).toBe('');
        expect(approverProblem({ ...empty, manager: BOSS }, 'Leony', 'u-me', 'GM_ONLY')).toMatch(/^Pilih gm/);
        expect(approverProblem({ ...empty, kind: 'WEBSITE', gm: GM }, 'Leony', 'u-me', 'GM_ONLY')).toMatch(/^Pilih atasan langsung/);
        expect(approverProblem(empty, 'Leony', 'u-me', 'OPTIONAL')).toBe('');
        expect(approverProblem({ ...empty, manager: { name: 'Pak Hendra', jobTitle: '', manual: true } }, 'Leony', 'u-me', 'OPTIONAL')).toBe('Atasan: jabatan minimal 2 huruf');
        expect(approverProblem({ ...empty, gm: GM }, 'Leony', 'u-gm', 'OPTIONAL')).toBe('GM tidak boleh diri sendiri');
        expect(efMissing(form({ to: '2027-01-01', manager: emptyApprover(), gm: emptyApprover() }), false, 'Leony', 'u-me', 'OPTIONAL')).toBe('');
        expect(toEformPayload(form({ manager: emptyApprover() }), 'Leony')).not.toHaveProperty('manager');
    });
    it('Synology NAS needs no signers', () => {
        expect(approverProblem({ kind: 'SYNOLOGY_NAS', manager: emptyApprover(), gm: emptyApprover() }, 'Leony')).toBe('');
    });
});

describe('addNasFolder', () => {
    it('adds a folder, rejects an empty path and a path already on the same server', () => {
        const first = addNasFolder([], { srv: 'NAS1', path: '/QC/Laporan', rw: 'RO' });
        expect(first).toEqual({ folders: [{ srv: 'NAS1', path: '/QC/Laporan', rw: 'RO' }] });
        expect(addNasFolder(first.folders, { srv: 'NAS1', path: ' ', rw: 'RO' })).toEqual({ error: 'Isi path folder' });
        expect(addNasFolder(first.folders, { srv: 'NAS1', path: '/qc/laporan', rw: 'RW' })).toEqual({ error: 'Folder sudah ada' });
        expect(addNasFolder(first.folders, { srv: 'NAS2', path: '/QC/Laporan', rw: 'RO' }).folders).toHaveLength(2);
    });
});

describe('toEformPayload', () => {
    it('sends the job title the requester typed for a listed signer, and leaves it out when blank', () => {
        const edited = toEformPayload(form({ to: '2027-01-01', manager: { ...BOSS, jobTitle: ' Section Head QC ' }, gm: { ...BOSS, userId: 'u-gm', name: 'Gita', jobTitle: '  ' } }), 'Leony');
        expect(edited.manager).toEqual({ userId: 'u-boss', jobTitle: 'Section Head QC' });
        expect(edited.gm).toEqual({ userId: 'u-gm' });
        expect(toPreviewPdfPayload(form({ manager: { ...BOSS, jobTitle: 'Section Head QC' } })).manager).toEqual({ userId: 'u-boss', jobTitle: 'Section Head QC' });
    });

    it('maps the form to the backend request: simple flow omits manager/signature, legacy sends them', () => {
        const simple = toEformPayload(form({ to: '2027-01-01', dept: 'QC', managerId: 'm-1' }), 'Leony');
        expect(simple).toMatchObject({
            formType: 'VPN', startDate: '2026-11-23', endDate: '2027-01-01', termsAccepted: true, useAppApproval: false,
            requesterName: 'Leony', requesterDepartment: 'QC',
        });
        expect(simple.managerId).toBeUndefined();
        expect(simple.manager).toEqual({ userId: 'u-boss', jobTitle: 'Kepala QC' });
        expect(simple.gm).toEqual({ userId: 'u-gm', jobTitle: 'GM' });
        expect(simple.signatureData).toBeUndefined();
        expect(simple.formData).toMatchObject({ alasan: 'WFH' });

        const legacy = toEformPayload(form({ to: '2027-01-01', dept: 'QC', useAppApproval: true, gm: { name: ' Pak Hendra ', jobTitle: ' Direktur ', manual: true } }), 'Leony');
        expect(legacy).toMatchObject({
            formType: 'VPN', useAppApproval: true, manager: { userId: 'u-boss', jobTitle: 'Kepala QC' }, gm: { name: 'Pak Hendra', jobTitle: 'Direktur' },
            signatureData: 'data:image/png;base64,AAAA',
        });
    });

    it('a permanent access sends no end date; an email address is sent in full', () => {
        const payload = toEformPayload(form({ kind: 'EMAIL', email: 'budi.santoso', emailType: 'SHARING', to: '' }), 'Leony');
        expect(payload.endDate).toBeUndefined();
        expect(payload.formData).toMatchObject({ emailAddress: 'budi.santoso@kapalapi.co.id' });
    });

    it('NAS payload keeps the uploaded screenshot references, not only a count', () => {
        const form = { ...emptyEform('SYNOLOGY_NAS', '2026-12-01'), shotUrls: ['/uploads/a.png', '/uploads/b.png'] };
        expect(toEformPayload(form, 'Leony')).toMatchObject({ formData: { screenshots: ['/uploads/a.png', '/uploads/b.png'] } });
    });
});


describe('metadata hostname VPN', () => {
    const form = { ...emptyEform('VPN', '2026-11-23'), need: 'REMOTE', to: '2026-12-23', reason: 'Uji formulir' };

    it('permintaan lama dapat diubah tanpa hostname', () => {
        expect(efMissing(form, true)).toBe('');
        expect(toEformPayload(form, 'Pemohon', true).formData).not.toHaveProperty('hostname');
    });

    it('perubahan isian tidak menghapus hostname tersimpan meski opsi disembunyikan', () => {
        const network = { ...form, need: 'NETWORK', host: 'PC-QC-0024' };
        expect(toEformPayload(network, 'Pemohon', true).formData).toHaveProperty('hostname', 'PC-QC-0024');
        expect(toEformPayload(network, 'Pemohon').formData).not.toHaveProperty('hostname');
    });
});

describe('departemen, divisi, jabatan', () => {
    it('dikirim di pengajuan dan di pratinjau PDF, dipangkas dari spasi', () => {
        const filled = form({ to: '2027-01-01', dept: ' SECURITY & NETWORK ', division: ' Divisi ICT ', jobTitle: ' Engineer ' });
        expect(toEformPayload(filled, 'Leony')).toMatchObject({ requesterDepartment: 'SECURITY & NETWORK', requesterDivision: 'Divisi ICT', requesterJobTitle: 'Engineer' });
        expect(toPreviewPdfPayload(filled)).toMatchObject({ requesterDepartment: 'SECURITY & NETWORK', requesterDivision: 'Divisi ICT', requesterJobTitle: 'Engineer' });
    });

    it('kosong di pratinjau berarti tidak dikirim, supaya server memakai profil', () => {
        const payload = toPreviewPdfPayload(form());
        expect(payload.requesterDivision).toBeUndefined();
        expect(payload.requesterJobTitle).toBeUndefined();
    });
});

describe('starter reason validation', () => {
    it('rejects uncompleted starter reason prefixes', () => {
        expect(efMissing(form({ to: '2027-01-01', reason: 'Bekerja dari rumah untuk ' }))).toBe('Lengkapi contoh dengan pekerjaan Anda sebelum mengirim.');
        expect(efMissing(form({ to: '2027-01-01', reason: 'Bekerja dari rumah untuk memeriksa pesanan' }))).toBe('');
    });
});

describe('VPN 2027 3-slot signer rules', () => {
    const KADEP = { userId: 'u-kadep', name: 'Rima Putri', jobTitle: 'Kepala Departemen', manual: false };
    const KADIV = { userId: 'u-kadiv', name: 'Raka Putra', jobTitle: 'Kepala Divisi', manual: false };
    const vpn2027 = (over: Partial<EformForm> = {}): EformForm => ({
        ...emptyEform('VPN', '2027-01-01', 'VPN_2027'),
        need: 'NETWORK', to: '2027-06-01', reason: 'Memeriksa laporan dari rumah', terms: true,
        ...over,
    });

    it('detects VPN_2027 only on VPN forms with signerRuleVersion VPN_2027', () => {
        expect(isVpn2027Form({ kind: 'VPN', signerRuleVersion: 'VPN_2027' })).toBe(true);
        expect(isVpn2027Form({ kind: 'WEBSITE', signerRuleVersion: 'VPN_2027' })).toBe(false);
        expect(isVpn2027Form({ kind: 'VPN', signerRuleVersion: null })).toBe(false);
    });

    it('computes required signers for STANDARD, GM_ONLY, and OPTIONAL on VPN_2027', () => {
        expect(requiredSigners('STANDARD', 'VPN', 'VPN_2027')).toMatchObject({ manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: true });
        expect(requiredSigners('GM_ONLY', 'VPN', 'VPN_2027')).toMatchObject({ manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: false });
        expect(requiredSigners('OPTIONAL', 'VPN', 'VPN_2027')).toMatchObject({ manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false });
        expect(requiredSigners('GM_ONLY', 'EMAIL', 'VPN_2027')).toMatchObject({ manager: true, gm: true });
    });

    it('STANDARD requires either Kadep or Kadiv plus GM; allows both Kadep and Kadiv', () => {
        expect(approverProblem(vpn2027({ gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('Isi salah satu: Kadep atau Kadiv');
        expect(approverProblem(vpn2027({ manager: KADEP }), 'Leony', 'u-1', 'STANDARD')).toContain('GM');
        expect(approverProblem(vpn2027({ manager: KADEP, gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('');
        expect(approverProblem(vpn2027({ kadiv: KADIV, gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('');
        expect(approverProblem(vpn2027({ manager: KADEP, kadiv: KADIV, gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('');
    });

    it('GM_ONLY requires only GM; OPTIONAL requires nobody', () => {
        expect(approverProblem(vpn2027(), 'Leony', 'u-1', 'GM_ONLY')).toContain('GM');
        expect(approverProblem(vpn2027({ gm: GM }), 'Leony', 'u-1', 'GM_ONLY')).toBe('');
        expect(approverProblem(vpn2027(), 'Leony', 'u-1', 'OPTIONAL')).toBe('');
    });

    it('rejects self-selection or duplicate person across Kadep, Kadiv, and GM', () => {
        expect(approverProblem(vpn2027({ kadiv: { ...KADIV, userId: 'u-1' }, gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('Kadiv tidak boleh diri sendiri');
        expect(approverProblem(vpn2027({ manager: KADEP, kadiv: { ...KADEP }, gm: GM }), 'Leony', 'u-1', 'STANDARD')).toBe('Kadep dan Kadiv harus orang yang berbeda');
        expect(approverProblem(vpn2027({ kadiv: KADIV, gm: { ...KADIV } }), 'Leony', 'u-1', 'STANDARD')).toBe('Kadiv dan GM harus orang yang berbeda');
    });

    it('includes kadiv in create and preview payloads for VPN_2027 only', () => {
        const payload = toEformPayload(vpn2027({ kadiv: KADIV, gm: GM }), 'Leony');
        expect(payload).toMatchObject({ kadiv: { userId: 'u-kadiv', jobTitle: 'Kepala Divisi' }, gm: { userId: 'u-gm', jobTitle: 'GM' } });
        expect(payload).not.toHaveProperty('manager');
        const preview = toPreviewPdfPayload(vpn2027({ kadiv: KADIV, gm: GM }));
        expect(preview).toMatchObject({ kadiv: { userId: 'u-kadiv', jobTitle: 'Kepala Divisi' } });

        const emailPayload = toEformPayload({ ...emptyEform('EMAIL', '2027-01-01', 'VPN_2027'), email: 'a', reason: 'kerja', terms: true, manager: KADEP, kadiv: KADIV, gm: GM }, 'Leony');
        expect(emailPayload).not.toHaveProperty('kadiv');
    });

    it('forwards optional uploaded signatureData in paper-upload preview and create payloads', () => {
        const withSig = vpn2027({ gm: GM, signature: 'data:image/png;base64,BBBB', signatureSourceOpt: 'upload' });
        expect(toPreviewPdfPayload(withSig)).toMatchObject({ signatureData: 'data:image/png;base64,BBBB' });
        expect(toEformPayload(withSig, 'Leony')).toMatchObject({ signatureData: 'data:image/png;base64,BBBB', signatureSource: 'upload' });
    });

    it('sanitizeEformDraft clears legacy VPN Atasan signers and keeps safe user inputs', () => {
        const initial = emptyEform('VPN', '2027-01-01', 'VPN_2027');
        const legacy = {
            kind: 'VPN', from: '2026-12-01', to: '2027-03-01', reason: 'Akses ERP', dept: 'Sales',
            useAppApproval: true, managerId: 'old-id', manager: { userId: 'old-boss', name: 'Pak Lama', jobTitle: 'Atasan', manual: false },
            gm: { userId: 'old-gm', name: 'Bu GM', jobTitle: 'GM', manual: false },
        };
        const clean = sanitizeEformDraft(legacy, initial, 'VPN_2027');
        expect(clean.reason).toBe('Akses ERP');
        expect(clean.dept).toBe('Sales');
        expect(clean.useAppApproval).toBe(false);
        expect(clean.signerRuleVersion).toBe('VPN_2027');
        expect(clean.managerId).toBe('');
        expect(clean.manager).toEqual(emptyApprover());
        expect(clean.kadiv).toEqual(emptyApprover());
        expect(clean.gm).toEqual(emptyApprover());
    });
});

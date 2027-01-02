import {
    APPROVER_FONT_MAX,
    APPROVER_FONT_MIN,
    APPROVER_MAX_LINES,
    fitApproverText,
    validateVpn2027ApproverText,
    VPN_2027_COL_W,
    VPN_2027_PAD_X,
    VPN_2027_VALUE_W,
} from './eform-approver-text-fit';

describe('eform-approver-text-fit (shared PDF measurement helper)', () => {
    it('matches the mockup geometry: colW = 175 pt, PAD_X = 10 pt, valueW = 117 pt', () => {
        expect(VPN_2027_COL_W).toBeCloseTo(175, 4);
        expect(VPN_2027_PAD_X).toBe(10);
        expect(VPN_2027_VALUE_W).toBeCloseTo(117, 4);
        expect(APPROVER_FONT_MAX).toBe(7.5);
        expect(APPROVER_FONT_MIN).toBe(6);
        expect(APPROVER_MAX_LINES).toBe(2);
    });

    it('keeps short values on 1 line at 7.5 pt', () => {
        const fit = fitApproverText('Wulan Anggraini');
        expect(fit).toMatchObject({ fits: true, fontSize: 7.5, lines: ['Wulan Anggraini'] });
    });

    it('fits all names and job titles from mockup long.pdf within 7.5 -> 6 pt and max 2 lines', () => {
        const samples = [
            'Muhammad Arya Pradipta Wicaksono',
            'Kepala Departemen Pengendalian Persediaan',
            'Anindya Lestari Kusumawardhani',
            'Kepala Divisi Perencanaan dan Pengembangan',
            'Raden Dimas Wibisono Pranaditya',
            'General Manager Operasional Regional',
        ];
        for (const text of samples) {
            const fit = fitApproverText(text);
            expect(fit.fits).toBe(true);
            expect(fit.fontSize).toBeGreaterThanOrEqual(6);
            expect(fit.fontSize).toBeLessThanOrEqual(7.5);
            expect(fit.lines.length).toBeGreaterThanOrEqual(1);
            expect(fit.lines.length).toBeLessThanOrEqual(2);
            expect(fit.lines.join(' ').replace(/\s+/g, ' ')).toBe(text);
        }
    });

    it('rejects values that still exceed 2 lines at 6 pt with a clear correction message', () => {
        const tooLong = 'Kepala Departemen Pengembangan Infrastruktur Sistem Informasi Teknologi Korporat Regional';
        const fit = fitApproverText(tooLong);
        expect(fit.fits).toBe(false);
        expect(validateVpn2027ApproverText('Kadep', 'Budi Santoso', tooLong)).toMatch(/Kadep:.*jabatan.*terlalu panjang/i);
        expect(validateVpn2027ApproverText('Kadiv', tooLong, 'Kepala Divisi')).toMatch(/Kadiv:.*nama.*terlalu panjang/i);
        expect(validateVpn2027ApproverText('GM', 'Bimo Hartanto', 'General Manager')).toBeNull();
    });

    it('rejects a single unbroken token wider than the column even at 6 pt instead of silently truncating', () => {
        const unbroken = 'A'.repeat(60);
        expect(fitApproverText(unbroken).fits).toBe(false);
        expect(validateVpn2027ApproverText('GM', unbroken, 'GM')).toMatch(/terlalu panjang/i);
    });
});

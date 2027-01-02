import { approversOfFlow } from './eform-approver-pdf';
import { EFormStatus, EFormType } from './entities';
import { paperForm, readText } from '../request-flow/pdf/signed-form.fixture';

const pdfParse = require('pdf-parse');

describe('EFormPdfService VPN_2027 3-column layout & coordinates', () => {
    const baseReq = (over: object = {}) => ({
        id: 'req-vpn-2027',
        formType: EFormType.VPN,
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        requesterName: 'Rangga Prakoso',
        requesterEmail: 'rangga@example.invalid',
        requesterJobTitle: 'Staf',
        requesterDepartment: 'Penjualan',
        documentNumber: 'F/ICT/04/0031',
        formData: { kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', alasan: 'Memeriksa pesanan pelanggan dari rumah.', divisi: 'Sales' },
        signatures: [],
        createdAt: new Date('2027-01-01T08:00:00Z'),
        ...over,
    });

    it('keeps Dokumen No., Revisi No., Berlaku Tgl., IP Server, Username, Password, and DIISI OLEH ICT coordinates identical to 2-column legacy', async () => {
        const legacy = await paperForm();
        const vpn2027 = await (async () => {
            const PDFDocument = require('pdfkit');
            const { EFormPdfService } = require('./eform-pdf.service');
            const { paperRequest } = require('../request-flow/pdf/signed-form.fixture');
            const proto = PDFDocument.prototype;
            const { rect, text } = proto;
            const labels = new Map<string, [number, number]>();
            const boxes: [number, number, number, number][] = [];
            proto.rect = function (...args: unknown[]) { boxes.push(args as [number, number, number, number]); return rect.apply(this, args); };
            proto.text = function (...args: unknown[]) {
                if (typeof args[1] === 'number') labels.set(String(args[0]), [args[1], args[2] as number]);
                return text.apply(this, args);
            };
            try {
                const approvers = approversOfFlow({
                    signerRuleVersion: 'VPN_2027',
                    signerPolicy: 'STANDARD',
                    managerName: 'Muhammad Arya Pradipta Wicaksono',
                    managerJobTitle: 'Kepala Departemen Pengendalian Persediaan',
                    kadivName: 'Anindya Lestari Kusumawardhani',
                    kadivJobTitle: 'Kepala Divisi Perencanaan dan Pengembangan',
                    gmName: 'Raden Dimas Wibisono Pranaditya',
                    gmJobTitle: 'General Manager Operasional Regional',
                });
                const pdf = await new EFormPdfService().generatePdf(paperRequest(), undefined, { qrText: '999999-TST-0001/v1', version: 1 }, approvers);
                const top = (label: string) => labels.get(label)![1] - 3;
                const row = (label: string, next: string): [number, number, number, number] => [297.5, top(label), 262.5, top(next) - top(label)];
                const ictTop = labels.get('Akses Dibuat Pada:')![1] - 2;
                const ict = boxes.filter((b) => b[0] === 115 && b[1] >= ictTop - 0.1);
                return {
                    pdf,
                    cells: {
                        number: [415, 32, 145, 12],
                        server: row('IP Server:', 'Username:'),
                        username: row('Username:', 'Password:'),
                        password: row('Password:', 'Divisi:'),
                        grantedOn: ict[0],
                        grantedBy: ict[1],
                        signature: ict[2],
                    },
                    ictHeadingY: labels.get('DIISI OLEH ICT')![1],
                };
            } finally {
                proto.rect = rect;
                proto.text = text;
            }
        })();

        for (const key of ['number', 'server', 'username', 'password', 'grantedOn', 'grantedBy', 'signature'] as const) {
            for (let i = 0; i < 4; i++) {
                expect(vpn2027.cells[key][i]).toBeCloseTo(legacy.cells[key][i], 2);
            }
        }
        expect(await readText(vpn2027.pdf)).toHaveLength(1);
    });

    it('always prints all 3 columns (Kadep | Kadiv | GM), even when empty or GM+ with zero signers, and keeps Revisi No.: 00', async () => {
        const { EFormPdfService } = require('./eform-pdf.service');
        const svc = new EFormPdfService();

        const cases = [
            approversOfFlow({ signerRuleVersion: 'VPN_2027', signerPolicy: 'STANDARD', managerName: 'Wulan Anggraini', managerJobTitle: 'Kepala Departemen Sales', kadivName: 'Raka Putra', kadivJobTitle: 'Kepala Divisi Operasional', gmName: 'Bimo Hartanto', gmJobTitle: 'General Manager' }),
            approversOfFlow({ signerRuleVersion: 'VPN_2027', signerPolicy: 'STANDARD', managerName: 'Wulan Anggraini', managerJobTitle: 'Kepala Departemen Sales', gmName: 'Bimo Hartanto', gmJobTitle: 'General Manager' }),
            approversOfFlow({ signerRuleVersion: 'VPN_2027', signerPolicy: 'GM_ONLY', gmName: 'Bimo Hartanto', gmJobTitle: 'General Manager' }),
            approversOfFlow({ signerRuleVersion: 'VPN_2027', signerPolicy: 'OPTIONAL' }),
        ];

        for (const approvers of cases) {
            const pdf = await svc.generatePdf(baseReq(), undefined, { qrText: '010127-BDG-0001/v1', version: 1 }, approvers);
            const [page] = await readText(pdf);
            const kadep = page.find((t) => t.str === 'Kadep');
            const kadiv = page.find((t) => t.str === 'Kadiv');
            const gm = page.find((t) => t.str === 'GM');
            expect(kadep && kadiv && gm).toBeTruthy();
            expect(kadep!.x).toBeLessThan(kadiv!.x);
            expect(kadiv!.x).toBeLessThan(gm!.x);
            expect(kadep!.y).toBeCloseTo(kadiv!.y, 1);
            expect(kadiv!.y).toBeCloseTo(gm!.y, 1);
            const text = ((await pdfParse(new Uint8Array(pdf))).text as string).replace(/\s+/g, ' ');
            expect(text).toContain('Revisi No.');
            expect(text).toContain(': 00');
            expect(text).toContain('Berlaku Tgl.');
            expect(text).toContain('DIISI OLEH ICT');
        }
    });

    it('prints long names and job titles in full without ellipsis truncation', async () => {
        const { EFormPdfService } = require('./eform-pdf.service');
        const approvers = approversOfFlow({
            signerRuleVersion: 'VPN_2027',
            signerPolicy: 'STANDARD',
            managerName: 'Muhammad Arya Pradipta Wicaksono',
            managerJobTitle: 'Kepala Departemen Pengendalian Persediaan',
            kadivName: 'Anindya Lestari Kusumawardhani',
            kadivJobTitle: 'Kepala Divisi Perencanaan dan Pengembangan',
            gmName: 'Raden Dimas Wibisono Pranaditya',
            gmJobTitle: 'General Manager Operasional Regional',
        });
        const pdf = await new EFormPdfService().generatePdf(baseReq(), undefined, { qrText: '010127-BDG-0001/v1', version: 1 }, approvers);
        const text = ((await pdfParse(new Uint8Array(pdf))).text as string).replace(/\s+/g, ' ');
        for (const expected of [
            'Muhammad Arya Pradipta Wicaksono',
            'Kepala Departemen Pengendalian Persediaan',
            'Anindya Lestari Kusumawardhani',
            'Kepala Divisi Perencanaan dan Pengembangan',
            'Raden Dimas Wibisono Pranaditya',
            'General Manager Operasional Regional',
        ]) {
            expect(text).toContain(expected);
        }
        expect(text).not.toContain('…');
        // No truncation ellipsis on filled Nama/Jabatan lines (Tanggal keeps dotted fill line).
        expect(text).toContain('Tanggal:......................');
        expect(text).not.toMatch(/Pranaditya\.\.\.|Wicaksono\.\.\.|Kusumawardhani\.\.\.|Persediaan\.\.\.|Pengembangan\.\.\.|Regional\.\.\./);
    });

    it('uses neutral "TTD: lihat halaman 2" only on filled columns and requester for VPN_2027 TWO_PAGE, while legacy keeps "TTD basah"', async () => {
        const { EFormPdfService } = require('./eform-pdf.service');
        const svc = new EFormPdfService();

        const vpn2027Two = approversOfFlow({
            signerRuleVersion: 'VPN_2027',
            signerPolicy: 'STANDARD',
            managerName: 'Wulan Anggraini',
            managerJobTitle: 'Kepala Departemen Sales',
            gmName: 'Bimo Hartanto',
            gmJobTitle: 'General Manager',
        });
        const pdf2027 = await svc.generatePdf(baseReq(), undefined, { qrText: '010127-BDG-0001/v1', version: 1 }, vpn2027Two, { page: 2, pages: 1 });
        const text2027 = ((await pdfParse(new Uint8Array(pdf2027))).text as string).replace(/\s+/g, ' ');
        expect(text2027).not.toContain('TTD basah');
        // Requester + Kadep + GM (Kadiv is empty so must NOT say "TTD: lihat halaman 2").
        expect(text2027.match(/TTD: lihat halaman 2/g)).toHaveLength(3);

        const legacy = approversOfFlow({ managerName: 'Siti', gmName: 'Andi' });
        const pdfLegacy = await svc.generatePdf(baseReq(), undefined, { qrText: '010127-BDG-0001/v1', version: 1 }, legacy, { page: 2, pages: 1 });
        const textLegacy = ((await pdfParse(new Uint8Array(pdfLegacy))).text as string).replace(/\s+/g, ' ');
        expect(textLegacy.match(/TTD basah: lihat halaman 2/g)).toHaveLength(3);
    });
});

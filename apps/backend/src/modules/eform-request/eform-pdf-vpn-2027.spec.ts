import { APPROVER_BLOCK_HEIGHT, approversOfFlow } from './eform-approver-pdf';
import { fitApproverText } from './eform-approver-text-fit';
import { EFormStatus, EFormType } from './entities';
import { readPosition } from '../request-flow/pdf/signed-form-position';
import { A4, flat, paperForm, paperRequest, positionOf, readText } from '../request-flow/pdf/signed-form.fixture';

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

    it('keeps worst-case 2-line Nama + 2-line Jabatan at 7.5 pt (~5 pt over 92 pt) clear of DIISI OLEH ICT and aligned with findPosition geometry', async () => {
        const signers = [
            { name: 'Muhammad Arya Pradipta Wicaksono', jobTitle: 'Kepala Departemen Pengendalian Persediaan' },
            { name: 'Anindya Lestari Kusumawardhani', jobTitle: 'Kepala Divisi Perencanaan dan Pengembangan' },
            { name: 'Raden Dimas Wibisono Pranaditya', jobTitle: 'General Manager Operasional Regional' },
        ];
        for (const s of signers) {
            const nameFit = fitApproverText(s.name);
            const jobFit = fitApproverText(s.jobTitle);
            expect({ fontSize: nameFit.fontSize, lines: nameFit.lines.length, fits: nameFit.fits }).toEqual({ fontSize: 7.5, lines: 2, fits: true });
            expect({ fontSize: jobFit.fontSize, lines: jobFit.lines.length, fits: jobFit.fits }).toEqual({ fontSize: 7.5, lines: 2, fits: true });
        }

        const legacy = await paperForm();
        const PDFDocument = require('pdfkit');
        const { EFormPdfService } = require('./eform-pdf.service');
        const proto = PDFDocument.prototype;
        const { rect, text } = proto;
        const labels = new Map<string, [number, number]>();
        const labelYs = new Map<string, number[]>();
        const boxes: [number, number, number, number][] = [];
        proto.rect = function (...args: unknown[]) { boxes.push(args as [number, number, number, number]); return rect.apply(this, args); };
        proto.text = function (...args: unknown[]) {
            if (typeof args[1] === 'number' && typeof args[2] === 'number') {
                const key = String(args[0]);
                labels.set(key, [args[1], args[2]]);
                labelYs.set(key, [...(labelYs.get(key) ?? []), args[2]]);
            }
            return text.apply(this, args);
        };

        let pdf: Buffer;
        let cells: Record<'number' | 'server' | 'username' | 'password' | 'grantedOn' | 'grantedBy' | 'signature', [number, number, number, number]>;
        let approverTopY: number;
        let tanggalY: number;
        let ictHeadingY: number;
        let pemohonTableTopY: number;
        try {
            const approvers = approversOfFlow({
                signerRuleVersion: 'VPN_2027',
                signerPolicy: 'STANDARD',
                managerName: signers[0].name,
                managerJobTitle: signers[0].jobTitle,
                kadivName: signers[1].name,
                kadivJobTitle: signers[1].jobTitle,
                gmName: signers[2].name,
                gmJobTitle: signers[2].jobTitle,
            });
            pdf = await new EFormPdfService().generatePdf(paperRequest(), undefined, { qrText: '999999-TST-0001/v1', version: 1 }, approvers);
            const top = (label: string) => labels.get(label)![1] - 3;
            const row = (label: string, next: string): [number, number, number, number] => [297.5, top(label), 262.5, top(next) - top(label)];
            const ictTop = labels.get('Akses Dibuat Pada:')![1] - 2;
            const ict = boxes.filter((b) => b[0] === 115 && b[1] >= ictTop - 0.1);
            cells = {
                number: [415, 32, 145, 12],
                server: row('IP Server:', 'Username:'),
                username: row('Username:', 'Password:'),
                password: row('Password:', 'Divisi:'),
                grantedOn: ict[0],
                grantedBy: ict[1],
                signature: ict[2],
            };
            approverTopY = labelYs.get('Kadep')![0];
            tanggalY = Math.max(...(labelYs.get('Tanggal') ?? []));
            ictHeadingY = labelYs.get('DIISI OLEH ICT')![0];
            pemohonTableTopY = labelYs.get('Nama:')![0] - 3;
        } finally {
            proto.rect = rect;
            proto.text = text;
        }

        // At 7.5 pt Helvetica, line box height is ~8.7 pt below baseline top; verify ~5 pt overflow past APPROVER_BLOCK_HEIGHT (92 pt)
        const tanggalLineHeight = 8.7;
        const tanggalBottomY = tanggalY + tanggalLineHeight;
        const usedApproverHeight = tanggalBottomY - approverTopY;
        expect(usedApproverHeight).toBeGreaterThan(APPROVER_BLOCK_HEIGHT);
        expect(usedApproverHeight).toBeLessThan(APPROVER_BLOCK_HEIGHT + 8);

        // Must stay clearly above both "DIISI OLEH ICT" heading and top edge of ICT boxes
        expect(tanggalBottomY).toBeLessThan(ictHeadingY - 12);
        expect(tanggalBottomY).toBeLessThan(cells.grantedOn[1] - 22);

        // Coordinates of Dokumen No., IP Server, Username, Password, and ICT boxes stay identical to legacy
        for (const key of ['number', 'server', 'username', 'password', 'grantedOn', 'grantedBy', 'signature'] as const) {
            for (let i = 0; i < 4; i++) {
                expect(cells[key][i]).toBeCloseTo(legacy.cells[key][i], 2);
            }
        }

        // Geometry contract matching `findPosition.ts` constants and server `readPosition` validator
        const FIND_POSITION = {
            TABLE_WIDTH: 525,
            HEADER_HEIGHT: 48,
            HEADER_GAP: 30,
            BOX_WIDTH: 160,
            BOX_TOPS: [0, 16, 32],
            BOX_HEIGHTS: [13, 13, 26],
            MIN_BOX_BELOW_TABLE: 300,
        };
        expect(cells.server[2] * 2).toBeCloseTo(FIND_POSITION.TABLE_WIDTH, 2);
        expect(pemohonTableTopY - (32 + FIND_POSITION.HEADER_HEIGHT)).toBeCloseTo(FIND_POSITION.HEADER_GAP, 2);
        expect(cells.grantedOn[1] - pemohonTableTopY).toBeGreaterThanOrEqual(FIND_POSITION.MIN_BOX_BELOW_TABLE);
        [cells.grantedOn, cells.grantedBy, cells.signature].forEach((box, i) => {
            expect(box[1] - cells.grantedOn[1]).toBeCloseTo(FIND_POSITION.BOX_TOPS[i], 2);
            expect(box[2]).toBeCloseTo(FIND_POSITION.BOX_WIDTH, 2);
            expect(box[3]).toBeCloseTo(FIND_POSITION.BOX_HEIGHTS[i], 2);
        });
        const checked = readPosition(positionOf(cells, flat), A4);
        expect(typeof checked).toBe('object');

        // Single rendered page with no overlapping text between Tanggal and DIISI OLEH ICT
        const pages = await readText(pdf);
        expect(pages).toHaveLength(1);
        const [page] = pages;
        const pdfTanggalYs = page.filter((t) => t.str === 'Tanggal').map((t) => t.y);
        const pdfIctHeading = page.find((t) => t.str === 'DIISI OLEH ICT');
        expect(pdfTanggalYs.length).toBe(3);
        expect(pdfIctHeading).toBeTruthy();
        expect(Math.max(...pdfTanggalYs)).toBeLessThan(pdfIctHeading!.y - 12);
    });
});

import * as PDFDocument from 'pdfkit';
import { boxHeight, drawFieldGrid } from './eform-pdf-wrap';
import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

const LONG_DEPT = 'SECURITY & NETWORK INFRASTRUCTURE AREA - SEMARANG - UNIT OPERASIONAL PELABUHAN TANJUNG EMAS';
const GRID_X = 35;
const GRID_W = 525;
const HALF = GRID_W / 2;

const newDoc = () => new PDFDocument({ size: 'A4', margin: 0 });

describe('drawFieldGrid', () => {
  it('keeps a short row at the minimum height', () => {
    const doc = newDoc();
    const end = drawFieldGrid(doc, GRID_X, 100, GRID_W, [{ left: { label: 'Nama:', value: 'Budi' }, right: { label: 'Nomor HP:', value: '-' } }]);
    expect(end - 100).toBeLessThan(16);
  });

  it('grows the row for a long left value so it never crosses into the right column', () => {
    const doc = newDoc();
    const short = drawFieldGrid(doc, GRID_X, 100, GRID_W, [{ left: { label: 'Departemen:', value: 'IT' }, right: { label: 'Password:', value: 'Diisi oleh ICT', muted: true } }]);
    const long = drawFieldGrid(doc, GRID_X, 100, GRID_W, [{ left: { label: 'Departemen:', value: LONG_DEPT }, right: { label: 'Password:', value: 'Diisi oleh ICT', muted: true } }]);
    expect(long).toBeGreaterThan(short + 8);

    // The value column is half minus label gutter and padding: the wrapped text must fit inside it.
    doc.font('Helvetica').fontSize(8);
    const valueWidth = HALF - 59 - 6;
    const lines = doc.heightOfString(LONG_DEPT, { width: valueWidth }) / doc.currentLineHeight();
    expect(lines).toBeGreaterThan(1);
    expect(long - 100).toBeGreaterThanOrEqual(lines * doc.currentLineHeight());
  });

  it('lets a single full-width cell hold a long Divisi on its own row', () => {
    const doc = newDoc();
    const end = drawFieldGrid(doc, GRID_X, 100, GRID_W, [{ left: { label: 'Divisi:', value: 'Divisi Teknologi Informasi' } }]);
    expect(end - 100).toBeLessThan(16);
  });
});

describe('boxHeight', () => {
  it('is taller for text that wraps', () => {
    const doc = newDoc();
    expect(boxHeight(doc, 'x'.repeat(10), 120)).toBeLessThan(17);
    expect(boxHeight(doc, 'folder '.repeat(40), 120)).toBeGreaterThan(40);
  });
});

describe('EFormPdfService long text', () => {
  const base = (over: Partial<EFormRequest>): EFormRequest => ({
    id: 'req-long', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT,
    requesterName: 'Bagas Pratama', requesterEmail: 'bagas.pratama.dengan.nama.sangat.panjang.sekali@kapalapi.co.id',
    requesterJobTitle: 'Senior Network Infrastructure and Security Operations Engineer Area Semarang',
    requesterDepartment: LONG_DEPT,
    formData: { divisi: 'Divisi Teknologi Informasi dan Transformasi Digital', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-01-23', alasan: 'Alasan panjang '.repeat(30) },
    signatures: [], createdAt: new Date('2026-01-23T08:00:00Z'), ...over,
  } as unknown as EFormRequest);

  it('prints every long value in full and keeps the table labels', async () => {
    const pdfParse = require('pdf-parse');
    const buffer = await new EFormPdfService().generatePdf(base({}));
    const text = (await pdfParse(buffer)).text.replace(/\s+/g, ' ');
    expect(text).toContain('Password:');
    expect(text).toContain('Divisi:');
    expect(text).toContain('SECURITY & NETWORK INFRASTRUCTURE AREA - SEMARANG');
    expect(text).toContain('PELABUHAN TANJUNG EMAS');
    expect(text).toContain('Transformasi Digital');
  });

  it('wraps long NAS folders, website lists and flashdisk info without losing text', async () => {
    const pdfParse = require('pdf-parse');
    const longPath = '/volume1/Departemen/Keuangan/Laporan-Tahunan/2026/Konsolidasi/Anak-Perusahaan/Draft-Final-Revisi-Terakhir';
    const nas = await new EFormPdfService().generatePdf(base({
      formType: EFormType.SYNOLOGY_NAS,
      formData: { dariTanggal: '2026-01-23', alasan: 'x', nasSelections: [{ nasId: 'SMG', nasName: 'SMG', folderPath: longPath, accessLevel: 'READ_WRITE' }] },
    }));
    expect((await pdfParse(nas)).text.replace(/\s+/g, '')).toContain('Draft-Final-Revisi-Terakhir');

    const web = await new EFormPdfService().generatePdf(base({ formType: EFormType.WEBSITE, requestedWebsites: Array.from({ length: 25 }, (_, i) => `situs-nomor-${i}.example.com`).join(', ') }));
    expect((await pdfParse(web)).text.replace(/\s+/g, '')).toContain('situs-nomor-24.example.com');

    const usb = await new EFormPdfService().generatePdf(base({ formType: EFormType.FLASHDISK, formData: { dariTanggal: '2026-01-23', alasan: 'x', hostname: 'PC-ACC-01', flashdiskInfo: 'SanDisk Ultra '.repeat(20) } }));
    expect((await pdfParse(usb)).text.replace(/\s+/g, ' ').match(/SanDisk Ultra/g)?.length).toBe(20);
  });

  it('labels a preview as DRAFT and prints the real number once it exists', async () => {
    const pdfParse = require('pdf-parse');
    const draft = await new EFormPdfService().generatePdf(base({ status: EFormStatus.DRAFT, documentNumber: null }));
    expect((await pdfParse(draft)).text).toContain('DRAFT - belum bernomor');
    const numbered = await new EFormPdfService().generatePdf(base({ documentNumber: 'F/ICT/04/0007' }));
    const text = (await pdfParse(numbered)).text;
    expect(text).toContain('F/ICT/04/0007');
    expect(text).not.toContain('DRAFT');
  });
});

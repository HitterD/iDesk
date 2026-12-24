import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

const makeLong = (tag: string, repeat = 10) =>
  `${tag}-START ` + `SECURITY & NETWORK INFRASTRUCTURE AREA SEMARANG PELABUHAN TANJUNG EMAS `.repeat(repeat) + `${tag}-END`;

const LONG_DEPT = makeLong('DEPT', 8);
const LONG_DIV = makeLong('DIVISI', 8);
const LONG_JOB = makeLong('JABATAN', 8);
const LONG_REASON = makeLong('ALASAN', 18);
const FOOTER = { qrText: 'TKT-0001/v3', version: 3, paperApprovalSlots: true };
const FOOTER_Y = 770;
const A4_HEIGHT = 842;

const base = (over: Partial<EFormRequest>): EFormRequest => ({
  id: 'req-overflow', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, documentNumber: 'F/ICT/04/0123',
  requesterName: 'Bagas Pratama', requesterEmail: 'bagas@kapalapi.co.id', requesterJobTitle: LONG_JOB, requesterDepartment: LONG_DEPT,
  formData: { divisi: LONG_DIV, kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: LONG_REASON, hostname: 'PC-01' },
  signatures: [], createdAt: new Date('2026-12-07T08:00:00Z'), ...over,
} as unknown as EFormRequest);

interface PageStats {
  page: number;
  text: string;
  maxBodyY: number;
  minFooterY: number;
}

async function inspectPages(request: EFormRequest, footer?: typeof FOOTER) {
  const pdfParse = require('pdf-parse');
  const buffer = await new EFormPdfService().generatePdf(request, undefined, footer);
  const perPage: PageStats[] = [];
  const parsed = await pdfParse(buffer, {
    pagerender: async (pageData: any) => {
      const tc = await pageData.getTextContent();
      const vp = pageData.getViewport(1.0);
      const items = tc.items
        .filter((it: any) => it.str?.trim())
        .map((it: any) => ({ str: it.str as string, yTop: vp.height - it.transform[5] }));
      const isFooter = (str: string) => Boolean(footer && (str.includes(footer.qrText) || str === `v${footer.version}`));
      const bodyY = items.filter((i: any) => !isFooter(i.str)).map((i: any) => i.yTop);
      const footerY = items.filter((i: any) => isFooter(i.str)).map((i: any) => i.yTop);
      const pageText = tc.items.map((it: any) => it.str).join(' ');
      perPage.push({
        page: perPage.length + 1,
        text: pageText.replace(/\s+/g, ' '),
        maxBodyY: bodyY.length ? Math.max(...bodyY) : 0,
        minFooterY: footerY.length ? Math.min(...footerY) : Infinity,
      });
      return pageText;
    },
  });
  return {
    pages: parsed.numpages as number,
    text: (parsed.text as string).replace(/\s+/g, ' '),
    perPage,
  };
}

describe('EFormPdfService multi-page long answers without truncation', () => {
  it('VPN: wraps full values without ellipsis, continues cleanly across pages above FOOTER_Y', async () => {
    const { pages, text, perPage } = await inspectPages(base({}), FOOTER);
    expect(pages).toBeGreaterThan(1);
    expect(text).toContain('DEPT-START');
    expect(text).toContain('DEPT-END');
    expect(text).toContain('DIVISI-START');
    expect(text).toContain('DIVISI-END');
    expect(text).toContain('JABATAN-START');
    expect(text).toContain('JABATAN-END');
    expect(text).toContain('ALASAN-START');
    expect(text).toContain('ALASAN-END');
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain(`: 1/${pages}`);
    for (const p of perPage) {
      expect(p.maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
      expect(p.minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
      expect(p.maxBodyY).toBeLessThan(p.minFooterY);
    }
  });

  it('NAS: renders all 30 long-path folders across pages without dropping items or truncating text', async () => {
    const folders = Array.from({ length: 30 }, (_, i) => ({
      nasId: 'SMG', nasName: 'SMG', accessLevel: 'READ_WRITE',
      folderPath: `/volume1/Departemen/Keuangan/${'Laporan-Konsolidasi-'.repeat(4)}FOLDER-END-${i}`,
    }));
    const { pages, text, perPage } = await inspectPages(
      base({ formType: EFormType.SYNOLOGY_NAS, formData: { divisi: LONG_DIV, dariTanggal: '2026-12-07', alasan: LONG_REASON, nasSelections: folders } }),
      FOOTER,
    );
    const compact = text.replace(/\s+/g, '');
    expect(pages).toBeGreaterThan(1);
    expect(text).not.toContain('folder lainnya');
    expect(compact).toContain('FOLDER-END-0');
    expect(compact).toContain('FOLDER-END-19');
    expect(compact).toContain('FOLDER-END-29');
    expect(text).toContain('DEPT-END');
    expect(text).toContain('ALASAN-END');
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain(`: 1/${pages}`);
    expect(perPage[1].text).toContain('Direktori / Path Folder');
    for (const p of perPage) {
      expect(p.maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
      expect(p.minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
    }
  });

  it('Website: renders full huge URL list across pages above FOOTER_Y and inside A4 height without footer', async () => {
    const sites = Array.from({ length: 200 }, (_, i) => `situs-nomor-${i}.example.com`).join(', ');
    const withFooter = await inspectPages(base({ formType: EFormType.WEBSITE, requestedWebsites: sites }), FOOTER);
    expect(withFooter.pages).toBeGreaterThan(1);
    expect(withFooter.text).toContain('situs-nomor-0.example.com');
    expect(withFooter.text).toContain('situs-nomor-199.example.com');
    expect(withFooter.text).toContain('ALASAN-END');
    expect(withFooter.text).toContain('DIISI OLEH ICT');
    // The label only stands where an answer really goes on.
    for (const p of withFooter.perPage.filter((page) => page.text.includes('Lanjutan:'))) expect(p.text).toMatch(/^Lanjutan: \S/);
    for (const p of withFooter.perPage) {
      expect(p.maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
      expect(p.minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
    }

    const noFooter = await inspectPages(base({ formType: EFormType.WEBSITE, requestedWebsites: sites }));
    expect(noFooter.pages).toBeGreaterThan(1);
    expect(noFooter.text).toContain('situs-nomor-199.example.com');
    for (const p of noFooter.perPage) {
      expect(p.maxBodyY).toBeLessThanOrEqual(A4_HEIGHT - 20);
    }
  });

  it('normal form keeps the standard 1-page layout above FOOTER_Y', async () => {
    const { pages, text, perPage } = await inspectPages(
      base({ requesterJobTitle: 'Staff', requesterDepartment: 'IT', formData: { divisi: 'Divisi ICT', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: 'WFH' } }),
      FOOTER,
    );
    expect(pages).toBe(1);
    expect(text).toContain(': 1/1');
    expect(perPage[0].maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
    expect(perPage[0].minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
  });
});

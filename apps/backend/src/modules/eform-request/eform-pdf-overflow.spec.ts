import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

const HUGE = 'SECURITY & NETWORK INFRASTRUCTURE AREA - SEMARANG - UNIT OPERASIONAL PELABUHAN TANJUNG EMAS '.repeat(8);
const FOOTER = { qrText: 'TKT-0001/v3', version: 3, paperApprovalSlots: true };
const FOOTER_Y = 770;
const A4_HEIGHT = 842;

const base = (over: Partial<EFormRequest>): EFormRequest => ({
  id: 'req-overflow', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, documentNumber: 'F/ICT/04/0123',
  requesterName: 'Bagas Pratama', requesterEmail: 'bagas@kapalapi.co.id', requesterJobTitle: HUGE, requesterDepartment: HUGE,
  formData: { divisi: HUGE, kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: HUGE, hostname: 'PC-01' },
  signatures: [], createdAt: new Date('2026-12-07T08:00:00Z'), ...over,
} as unknown as EFormRequest);

interface TextPos { str: string; yTop: number }

async function inspect(request: EFormRequest, footer?: typeof FOOTER) {
  const pdfParse = require('pdf-parse');
  const buffer = await new EFormPdfService().generatePdf(request, undefined, footer);
  const items: TextPos[] = [];
  const parsed = await pdfParse(buffer, {
    pagerender: async (pageData: any) => {
      const tc = await pageData.getTextContent();
      const vp = pageData.getViewport(1.0);
      for (const it of tc.items) {
        if (it.str?.trim()) items.push({ str: it.str, yTop: vp.height - it.transform[5] });
      }
      return tc.items.map((it: any) => it.str).join(' ');
    },
  });
  const isFooter = (item: TextPos) => Boolean(footer && (item.str.includes(footer.qrText) || item.str === `v${footer.version}`));
  const bodyItems = items.filter((item) => !isFooter(item));
  const footerItems = items.filter(isFooter);
  return {
    pages: parsed.numpages as number,
    text: (parsed.text as string).replace(/\s+/g, ' '),
    maxBodyY: Math.max(...bodyItems.map((i) => i.yTop)),
    minFooterY: footerItems.length ? Math.min(...footerItems.map((i) => i.yTop)) : Infinity,
  };
}

describe('EFormPdfService very long answers', () => {
  it('VPN: stays on one page above FOOTER_Y and still prints the ICT block and the footer', async () => {
    const { pages, text, maxBodyY, minFooterY } = await inspect(base({}), FOOTER);
    expect(pages).toBe(1);
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain('TKT-0001/v3');
    expect(maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
    expect(minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
    expect(maxBodyY).toBeLessThan(minFooterY);
  });

  it('NAS: many folders with very long paths stay on one page above FOOTER_Y, extra folders are summarised', async () => {
    const folders = Array.from({ length: 30 }, (_, i) => ({
      nasId: 'SMG', nasName: 'SMG', accessLevel: 'READ_WRITE', folderPath: `/volume1/Departemen/Keuangan/${'Laporan-Konsolidasi-'.repeat(6)}${i}`,
    }));
    const { pages, text, maxBodyY, minFooterY } = await inspect(
      base({ formType: EFormType.SYNOLOGY_NAS, formData: { divisi: HUGE, dariTanggal: '2026-12-07', alasan: HUGE, nasSelections: folders } }),
      FOOTER,
    );
    expect(pages).toBe(1);
    expect(text).toContain('dan 10 folder lainnya');
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain('TKT-0001/v3');
    expect(maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
    expect(minFooterY).toBeGreaterThanOrEqual(FOOTER_Y);
    expect(maxBodyY).toBeLessThan(minFooterY);
  });

  it('Website: a huge URL list stays on one page above FOOTER_Y and without footer stays inside A4 height', async () => {
    const sites = Array.from({ length: 300 }, (_, i) => `situs-nomor-${i}.example.com`).join(', ');
    const withFooter = await inspect(base({ formType: EFormType.WEBSITE, requestedWebsites: sites }), FOOTER);
    expect(withFooter.pages).toBe(1);
    expect(withFooter.text).toContain('DIISI OLEH ICT');
    expect(withFooter.maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
    expect(withFooter.maxBodyY).toBeLessThan(withFooter.minFooterY);

    const noFooter = await inspect(base({ formType: EFormType.WEBSITE, requestedWebsites: sites }));
    expect(noFooter.pages).toBe(1);
    expect(noFooter.maxBodyY).toBeLessThanOrEqual(A4_HEIGHT - 20);
  });

  it('a normal form is not scaled: no extra margin, same single page above FOOTER_Y', async () => {
    const { pages, maxBodyY, minFooterY } = await inspect(
      base({ requesterJobTitle: 'Staff', requesterDepartment: 'IT', formData: { kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: 'WFH' } }),
      FOOTER,
    );
    expect(pages).toBe(1);
    expect(maxBodyY).toBeLessThanOrEqual(FOOTER_Y - 6);
    expect(maxBodyY).toBeLessThan(minFooterY);
  });
});

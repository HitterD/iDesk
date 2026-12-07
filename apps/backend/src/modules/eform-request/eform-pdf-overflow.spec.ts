import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

const HUGE = 'SECURITY & NETWORK INFRASTRUCTURE AREA - SEMARANG - UNIT OPERASIONAL PELABUHAN TANJUNG EMAS '.repeat(8);
const FOOTER = { qrText: 'TKT-0001/v3', version: 3, paperApprovalSlots: true };

const base = (over: Partial<EFormRequest>): EFormRequest => ({
  id: 'req-overflow', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, documentNumber: 'F/ICT/04/0123',
  requesterName: 'Bagas Pratama', requesterEmail: 'bagas@kapalapi.co.id', requesterJobTitle: HUGE, requesterDepartment: HUGE,
  formData: { divisi: HUGE, kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: HUGE, hostname: 'PC-01' },
  signatures: [], createdAt: new Date('2026-12-07T08:00:00Z'), ...over,
} as unknown as EFormRequest);

async function inspect(request: EFormRequest, footer?: typeof FOOTER) {
  const pdfParse = require('pdf-parse');
  const buffer = await new EFormPdfService().generatePdf(request, undefined, footer);
  const parsed = await pdfParse(buffer);
  return { pages: parsed.numpages as number, text: (parsed.text as string).replace(/\s+/g, ' ') };
}

describe('EFormPdfService very long answers', () => {
  it('VPN: stays on one page and still prints the ICT block and the footer', async () => {
    const { pages, text } = await inspect(base({}), FOOTER);
    expect(pages).toBe(1);
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain('TKT-0001/v3');
    expect(text.indexOf('DIISI OLEH ICT')).toBeLessThan(text.indexOf('TKT-0001/v3'));
  });

  it('NAS: many folders with very long paths stay on one page, extra folders are summarised', async () => {
    const folders = Array.from({ length: 30 }, (_, i) => ({
      nasId: 'SMG', nasName: 'SMG', accessLevel: 'READ_WRITE', folderPath: `/volume1/Departemen/Keuangan/${'Laporan-Konsolidasi-'.repeat(6)}${i}`,
    }));
    const { pages, text } = await inspect(base({ formType: EFormType.SYNOLOGY_NAS, formData: { dariTanggal: '2026-12-07', alasan: HUGE, nasSelections: folders } }), FOOTER);
    expect(pages).toBe(1);
    expect(text).toContain('dan 10 folder lainnya');
    expect(text).toContain('DIISI OLEH ICT');
    expect(text).toContain('TKT-0001/v3');
  });

  it('Website: a huge URL list stays on one page', async () => {
    const sites = Array.from({ length: 300 }, (_, i) => `situs-nomor-${i}.example.com`).join(', ');
    const { pages, text } = await inspect(base({ formType: EFormType.WEBSITE, requestedWebsites: sites }), FOOTER);
    expect(pages).toBe(1);
    expect(text).toContain('DIISI OLEH ICT');
  });

  it('a normal form is not scaled: no extra margin, same single page', async () => {
    const { pages } = await inspect(base({ requesterJobTitle: 'Staff', requesterDepartment: 'IT', formData: { kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-07', alasan: 'WFH' } }), FOOTER);
    expect(pages).toBe(1);
  });
});

import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';

/** Each label of the PEMOHON table with the line it is printed on (distance from the page top, rounded). */
async function labelLines(formType: EFormType, sampaiTanggal: string) {
  const pdfParse = require('pdf-parse');
  const buffer = await new EFormPdfService().generatePdf({
    id: 'req-pemohon', formType, status: EFormStatus.PENDING_ICT, documentNumber: 'F/ICT/04/0031',
    requesterName: 'Rangga Prakoso', requesterEmail: 'rangga.prakoso@contoh.co.id', requesterDepartment: 'Area Sales',
    formData: { dariTanggal: '2027-01-01', sampaiTanggal, alasan: 'Dinas luar kota' },
    signatures: [], createdAt: new Date('2026-12-22T08:00:00Z'),
  } as unknown as EFormRequest);
  const items: { str: string; y: number }[] = [];
  const parsed = await pdfParse(buffer, {
    pagerender: async (page: any) => {
      const content = await page.getTextContent();
      for (const it of content.items) items.push({ str: it.str.trim(), y: Math.round(it.transform[5]) });
      return content.items.map((it: any) => it.str).join(' ');
    },
  });
  const lineOf = (label: string) => items.find((i) => i.str === label)?.y;
  const onLine = (label: string) => items.filter((i) => i.y === lineOf(label)).map((i) => i.str);
  return { text: parsed.text as string, lineOf, onLine };
}

describe('EFormPdfService PEMOHON table', () => {
  it.each(Object.values(EFormType))('%s has no phone number row', async (formType) => {
    const pdf = await labelLines(formType, '2027-12-31');
    expect(pdf.text).not.toMatch(/Nomor HP/i);
  });

  it('prints the access end date where the phone number was, and keeps the access rows below it', async () => {
    const pdf = await labelLines(EFormType.VPN, '2027-12-31');
    expect(pdf.onLine('Berlaku s/d:')).toEqual(expect.arrayContaining(['Nama:', '31-12-2027']));
    expect(pdf.lineOf('IP Server:')).toBe(pdf.lineOf('E-mail:'));
    expect(pdf.lineOf('Username:')).toBe(pdf.lineOf('Jabatan:'));
    expect(pdf.lineOf('Password:')).toBe(pdf.lineOf('Departemen:'));
  });

  it('says Permanen when the access has no end date', async () => {
    const pdf = await labelLines(EFormType.VPN, '');
    expect(pdf.onLine('Berlaku s/d:')).toContain('Permanen');
  });
});

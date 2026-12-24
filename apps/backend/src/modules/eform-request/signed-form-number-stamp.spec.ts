import { PDFDocument } from 'pdf-lib';
import { EFormPdfService } from './eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from './entities';
import { stampDocumentNumber } from './signed-form-number-stamp';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse');

const OLD_NO = 'F/ICT/04/0030';
const NEW_NO = 'F/ICT/04/0031';

const generated = (documentNumber: string): Promise<Buffer> => new EFormPdfService().generatePdf({
    id: 'req-1',
    formType: EFormType.VPN,
    status: EFormStatus.AWAITING_SIGNED_UPLOAD,
    approvalMode: 'PAPER_UPLOAD',
    requesterName: 'Billy Emanoel',
    requesterDepartment: 'Information System Development',
    requesterJobTitle: 'Developer',
    formData: { kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-17', sampaiTanggal: '2027-12-17', alasan: 'Bekerja dari rumah' },
    documentNumber,
    signatures: [],
    createdAt: new Date('2026-12-17T07:55:00Z'),
} as unknown as EFormRequest, undefined, { qrText: '171226-INF-0015/v1', version: 1 });

/** Text items of page 1 drawn last-wins: what a reader sees in the header cell. */
async function headerTexts(pdf: Buffer): Promise<string[]> {
    const items: string[] = [];
    await pdfParse(pdf, {
        max: 1,
        pagerender: async (page: any) => {
            const content = await page.getTextContent();
            for (const item of content.items) if (item.transform[5] > 780) items.push(item.str);
            return '';
        },
    });
    return items;
}

describe('stampDocumentNumber', () => {
    it('prints the new number on the header line of a form iDesk generated, after the old one', async () => {
        const pdf = await generated(OLD_NO);
        const result = await stampDocumentNumber(pdf, OLD_NO, NEW_NO);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const texts = await headerTexts(result.buffer);
        // The old text stays underneath the white box; the new line is drawn after it, so it is what shows.
        expect(texts.lastIndexOf(`: ${NEW_NO}`)).toBeGreaterThan(texts.indexOf(`: ${OLD_NO}`));
        expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe((await PDFDocument.load(pdf)).getPageCount());
    });

    it('can replace a number that was already replaced once', async () => {
        const pdf = await generated(OLD_NO);
        const once = await stampDocumentNumber(pdf, OLD_NO, NEW_NO);
        if (!once.ok) throw new Error('first stamp failed');
        const twice = await stampDocumentNumber(once.buffer, NEW_NO, 'F/ICT/04/0032');
        expect(twice.ok).toBe(true);
    });

    it('refuses when the old number is not on the page, e.g. a scan', async () => {
        const pdf = await generated('F/ICT/04/0099');
        await expect(stampDocumentNumber(pdf, OLD_NO, NEW_NO)).resolves.toEqual({ ok: false, reason: 'NOT_FOUND' });
    });

    it('does not match a longer number that merely starts with the old one', async () => {
        const pdf = await generated('F/ICT/04/00301');
        await expect(stampDocumentNumber(pdf, OLD_NO, NEW_NO)).resolves.toEqual({ ok: false, reason: 'NOT_FOUND' });
    });

    it('leaves a digitally signed PDF alone', async () => {
        const pdf = Buffer.concat([await generated(OLD_NO), Buffer.from('\n% /Type /Sig /ByteRange [0 1 2 3]\n')]);
        await expect(stampDocumentNumber(pdf, OLD_NO, NEW_NO)).resolves.toEqual({ ok: false, reason: 'DIGITALLY_SIGNED' });
    });

    it('reports a file that is not a PDF as unreadable', async () => {
        await expect(stampDocumentNumber(Buffer.from('not a pdf'), OLD_NO, NEW_NO)).resolves.toEqual({ ok: false, reason: 'UNREADABLE' });
    });

    // Node copies a small Buffer into a shared pool at a shifting offset, which pdf-parse's old pdf.js ignores.
    // Under 4 KB the file is pooled on every Node 24; since 24.24 the limit is 32 KB, so real signed forms are too.
    it('reads a small PDF every time, wherever Node puts it in its buffer pool', async () => {
        const doc = await PDFDocument.create();
        doc.addPage([595, 842]).drawText(`: ${OLD_NO}`, { x: 415, y: 800, size: 8 });
        const pdf = Buffer.from(await doc.save());
        expect(pdf.length).toBeLessThan(4096);

        const refusals: string[] = [];
        for (let attempt = 0; attempt < 20; attempt++) {
            Buffer.from('x'.repeat(1 + attempt * 37)); // moves the pool offset
            const result = await stampDocumentNumber(pdf, OLD_NO, NEW_NO);
            if (result.ok === false) refusals.push(result.reason);
        }
        expect(refusals).toEqual([]);
    });

    it('uses the small header size for a long number, like the generator', async () => {
        const pdf = await generated(OLD_NO);
        const result = await stampDocumentNumber(pdf, OLD_NO, 'F/ICT/04-NAS/000000031');
        expect(result.ok).toBe(true);
    });
});

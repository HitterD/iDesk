import { paperForm, readText } from '../request-flow/pdf/signed-form.fixture';

const SHORT_NAME = 'BUDI CONTOH';
const LONG_NAME = 'MUHAMMAD CONTOH PENGUJIAN PANJANG SEKALI';
const HUGE_NAME = Array(6).fill(LONG_NAME).join(' ');
/** Where the middle column of the requester's signature row starts its text, in points from the left. */
const NAME_COLUMN = { from: 205, to: 390 };

/** The printed lines of the name, between the "Nama Pemohon" heading and the dotted line under it. */
async function signatureRow(requesterName: string) {
  const { pdf } = await paperForm({ requesterName });
  const [page] = await readText(pdf);
  // The request date is written on the same dotted line, so it marks where the last line of the name belongs.
  const date = page.find((i) => i.str === '04-12-2026' && i.x < NAME_COLUMN.from)!;
  const heading = page.find((i) => i.str.startsWith('Nama') && i.x >= NAME_COLUMN.from && i.y < date.y && i.y > date.y - 40)!;
  const lines = page.filter((i) => i.x >= NAME_COLUMN.from && i.x < NAME_COLUMN.to && i.y > heading.y && i.y < date.y + 18);
  return { date, heading, lines };
}

describe('EFormPdfService requester name on its signature line', () => {
  it.each([SHORT_NAME, LONG_NAME, HUGE_NAME])('prints "%s" in full, above the line and below the heading', async (name) => {
    const { date, heading, lines } = await signatureRow(name);
    expect(lines.map((i) => i.str).join('').replace(/\s/g, '')).toContain(name.replace(/\s/g, ''));
    for (const line of lines) {
      // 1.5pt: a smaller font sits slightly lower in the same line box; the dotted line is about 6pt under the date.
      expect(line.y).toBeLessThan(date.y + 1.5);
      expect(line.y).toBeGreaterThan(heading.y + 5);
    }
  });

  // Printing on a signed scan looks for these cells (signed-form-position.ts). The numbers are those of forms already
  // printed, so a change here means old forms and new ones no longer agree.
  it.each([
    [SHORT_NAME, { server: 124.52, username: 138.768, password: 153.016, grantedOn: 621.151, grantedBy: 637.151, signature: 653.151 }],
    [LONG_NAME, { server: 134.04, username: 148.288, password: 162.536, grantedOn: 630.671, grantedBy: 646.671, signature: 662.671 }],
  ])('keeps the access table and the ICT boxes of "%s" where they were', async (name, tops) => {
    const { cells } = await paperForm({ requesterName: name });
    for (const [cell, top] of Object.entries(tops)) expect(cells[cell][1]).toBeCloseTo(top, 2);
  });
});

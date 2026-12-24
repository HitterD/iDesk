import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { DOC_NO_FIT_CHARS } from './eform-pdf.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse');

/** Why a signed form could not take the new number; the caller then asks for a new signature as before. */
export type StampRefusal = 'NOT_FOUND' | 'DIGITALLY_SIGNED' | 'UNREADABLE';
export type StampResult = { ok: true; buffer: Buffer } | { ok: false; reason: StampRefusal };

/** The number sits in the header table: only text in the top part of page 1 is a candidate. */
const HEADER_BAND = 0.25;
/** Font size the generator falls back to for long numbers (see DOC_NO_FIT_CHARS). */
const SMALL_DOC_NO_SIZE = 6;
const COVER_PAD = 1;
const DESCENT = 0.25;
const LINE = 1.2;

interface FoundText { str: string; x: number; y: number; width: number; size: number }

/** A signature field or signed byte range: changing a single byte voids it, so such a PDF is left alone. */
const isDigitallySigned = (pdf: Buffer): boolean => /\/ByteRange\s*\[|\/Type\s*\/Sig\b/.test(pdf.toString('latin1'));

const isWholeNumber = (str: string, at: number, len: number): boolean => !/[0-9A-Za-z]/.test(str.charAt(at + len));

/** Finds the text item on page 1's header band that carries the old number, with its position in PDF user space. */
async function findNumber(pdf: Buffer, oldNo: string): Promise<FoundText | null> {
    let found: FoundText | null = null;
    // Not a Buffer: pdf-parse's old pdf.js copies one into Node's shared pool (64 KB since Node 24.24) and misreads it.
    await pdfParse(new Uint8Array(pdf), {
        max: 1,
        pagerender: async (page: any) => {
            if ((page.rotate ?? 0) % 360 !== 0) return '';
            const [, y0, , y1] = page.view as number[];
            const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
            for (const item of content.items as Array<{ str: string; transform: number[]; width: number }>) {
                const at = item.str.indexOf(oldNo);
                const [, , c, d, x, y] = item.transform;
                if (at < 0 || !isWholeNumber(item.str, at, oldNo.length) || y < y1 - (y1 - y0) * HEADER_BAND) continue;
                found = { str: item.str, x, y, width: item.width, size: Math.hypot(c, d) };
                break;
            }
            return '';
        },
    });
    return found;
}

/**
 * Writes a new document number over the old one in a signed form that iDesk generated: the old text is covered by a
 * white box and the same line is printed again with the new number, same place and size. Scans, photos and PDFs whose
 * header no longer holds the old number as text are refused, as are digitally signed PDFs.
 */
export async function stampDocumentNumber(pdf: Buffer, oldNo: string, newNo: string): Promise<StampResult> {
    if (!oldNo) return { ok: false, reason: 'NOT_FOUND' };
    if (isDigitallySigned(pdf)) return { ok: false, reason: 'DIGITALLY_SIGNED' };
    let found: FoundText | null;
    let doc: PDFDocument;
    try {
        found = await findNumber(pdf, oldNo);
        doc = await PDFDocument.load(pdf, { updateMetadata: false });
    } catch {
        return { ok: false, reason: 'UNREADABLE' };
    }
    if (!found) return { ok: false, reason: 'NOT_FOUND' };
    const { str, x, y, width, size } = found as FoundText;

    const font = await doc.embedFont(StandardFonts.Helvetica);
    const text = str.replace(oldNo, newNo);
    const textSize = newNo.length > DOC_NO_FIT_CHARS ? Math.min(size, SMALL_DOC_NO_SIZE) : size;
    const coverWidth = Math.max(width, font.widthOfTextAtSize(text, textSize)) + COVER_PAD * 2;
    const page = doc.getPage(0);
    page.drawRectangle({ x: x - COVER_PAD, y: y - size * DESCENT, width: coverWidth, height: size * LINE, color: rgb(1, 1, 1) });
    page.drawText(text, { x, y, size: textSize, font, color: rgb(0, 0, 0) });
    return { ok: true, buffer: Buffer.from(await doc.save()) };
}

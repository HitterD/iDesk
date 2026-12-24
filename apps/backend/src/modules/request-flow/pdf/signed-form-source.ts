import { BadRequestException } from '@nestjs/common';
import { degrees, PDFDocument } from 'pdf-lib';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

/** Signed forms are one to three files; a longer PDF is not a form and would only cost memory. */
export const SCAN_MAX_PAGES = 12;
const A4_WIDTH = 595.28;
const PNG_AS_JPEG_QUALITY = 92;
/** EXIF orientation -> page rotation, for the four orientations that are not mirrored. */
const EXIF_ROTATION: Record<number, number> = { 1: 0, 3: 180, 6: 90, 8: 270 };

export const SCAN_UNUSABLE = 'Berkas form ber-TTD tidak bisa digabung (terkunci atau rusak). Minta file lain dari pemohon.';
const SCAN_TOO_LONG = `Form ber-TTD terlalu panjang (maks. ${SCAN_MAX_PAGES} halaman). Minta file yang berisi formnya saja.`;

/** A signature field or signed byte range: printing on such a page would void it, so it only becomes a separate page. */
const isDigitallySigned = (pdf: Buffer): boolean => /\/ByteRange\s*\[|\/Type\s*\/Sig\b/.test(pdf.toString('latin1'));

export interface ScanFile { bytes: Buffer; mimeType: string }
export interface SignedScan { doc: PDFDocument; digitallySigned: boolean }

/** All pages of a signed form in one document, in the order they were uploaded. Photos become A4-wide pages. */
export async function loadSignedScan(files: readonly ScanFile[]): Promise<SignedScan> {
    const doc = await PDFDocument.create();
    let digitallySigned = false;
    for (const file of files) {
        try {
            if (file.mimeType === 'application/pdf') {
                const source = await PDFDocument.load(file.bytes, { updateMetadata: false });
                if (source.getPageCount() + doc.getPageCount() > SCAN_MAX_PAGES) throw new BadRequestException(SCAN_TOO_LONG);
                digitallySigned ||= isDigitallySigned(file.bytes);
                (await doc.copyPages(source, source.getPageIndices())).forEach((page) => doc.addPage(page));
            } else {
                await addPhoto(doc, file);
            }
        } catch (err) {
            if (err instanceof BadRequestException) throw err;
            throw new BadRequestException(SCAN_UNUSABLE);
        }
    }
    if (doc.getPageCount() === 0) throw new BadRequestException(SCAN_UNUSABLE);
    return { doc, digitallySigned };
}

/** A JPEG goes in untouched (a phone's EXIF turn becomes the page's rotation); PNG and mirrored photos are re-encoded. */
async function addPhoto(doc: PDFDocument, file: ScanFile): Promise<void> {
    const { format, orientation = 1 } = await sharp(file.bytes).metadata();
    const rotation = EXIF_ROTATION[orientation];
    const untouched = format === 'jpeg' && rotation !== undefined;
    const jpeg = untouched
        ? file.bytes
        : await sharp(file.bytes).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: PNG_AS_JPEG_QUALITY }).toBuffer();
    const image = await doc.embedJpg(jpeg);
    const turned = untouched && (rotation === 90 || rotation === 270);
    const width = turned ? (A4_WIDTH * image.width) / image.height : A4_WIDTH;
    const height = (width * image.height) / image.width;
    const page = doc.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
    if (untouched && rotation) page.setRotation(degrees(rotation));
}

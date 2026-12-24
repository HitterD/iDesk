import {
    closePath, concatTransformationMatrix, degrees, fill, lineTo, moveTo, popGraphicsState, pushGraphicsState, rgb,
    setFillingRgbColor, StandardFonts, type PDFDocument, type PDFFont, type PDFImage, type PDFPage,
} from 'pdf-lib';
import {
    paperColor, readPosition, type Cell, type CellName, type PageSize, type Point, type PositionProblem, type SignedFormPosition,
} from './signed-form-position';

/** What goes on the scan. `access` and `number` are left out when the paper needs no such text. */
export interface OverlayText {
    number?: string;
    access?: { server: string; username: string; password: string };
    grantedOn: string;
    grantedBy: string;
    signaturePng?: Buffer;
}
export type OverlayProblem = PositionProblem | 'TEXT_TOO_LONG' | 'NUMBER_POSITION';

const MIN_FONT = 6;
/** Helvetica's ascender: where pdfkit puts the baseline below the top of a line. */
const ASCENT = 0.718;
const UNVERIFIED_SIGNATURE = '[TERVERIFIKASI SISTEM ICT]';
const INK = rgb(0, 0, 0);
const VERIFIED_INK = rgb(21 / 255, 128 / 255, 61 / 255);

/** Text start and the strip that hides the placeholder below it, in points inside the cell. */
interface Slot { x: number; y: number; right: number; size: number; bold: boolean; cover?: { left: number; right: number; inset: number } }
const ACCESS_SLOT: Slot = { x: 65, y: 3, right: 258, size: 8, bold: true, cover: { left: 62, right: 259, inset: 1.6 } };
const SLOTS: Record<Exclude<CellName, 'signature'>, Slot> = {
    number: { x: 72, y: 2.5, right: 143, size: 7.5, bold: false, cover: { left: 70, right: 143.6, inset: 1.2 } },
    server: ACCESS_SLOT,
    username: ACCESS_SLOT,
    password: ACCESS_SLOT,
    grantedOn: { x: 5, y: 3, right: 155, size: 7.5, bold: false },
    grantedBy: { x: 5, y: 3, right: 155, size: 7.5, bold: false },
};
const SIGNATURE_BOX = { width: 140, height: 22 };

/** The page as displayed (after its own rotation), and the way back from there to PDF coordinates. */
export function displayOf(page: PDFPage): PageSize & { toPdf: (p: Point) => Point; rotation: number } {
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const x0 = Math.max(media.x, crop.x);
    const y0 = Math.max(media.y, crop.y);
    const x1 = Math.min(media.x + media.width, crop.x + crop.width);
    const y1 = Math.min(media.y + media.height, crop.y + crop.height);
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const turned = rotation === 90 || rotation === 270;
    const toPdf = ([x, y]: Point): Point => {
        if (rotation === 90) return [x0 + y, y0 + x];
        if (rotation === 180) return [x1 - x, y0 + y];
        if (rotation === 270) return [x1 - y, y1 - x];
        return [x0 + x, y1 - y];
    };
    return { width: turned ? y1 - y0 : x1 - x0, height: turned ? x1 - x0 : y1 - y0, rotation, toPdf };
}

/**
 * Prints the access data and ICT's signature on the signed scan, following its tilt. The scan's own content stays as
 * it is underneath. Returns why it could not be done; the document is then unchanged and the caller makes two pages.
 */
export async function printOnScan(doc: PDFDocument, position: SignedFormPosition, text: OverlayText): Promise<OverlayProblem | null> {
    if (position.page >= doc.getPageCount()) return 'POSITION_INVALID';
    if (text.number && !position.number) return 'NUMBER_POSITION';
    const page = doc.getPage(position.page);
    const display = displayOf(page);
    const read = readPosition(position, display);
    if (typeof read === 'string') return read;

    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const entries: Array<[Exclude<CellName, 'signature'>, string]> = [
        ...(text.number ? [['number', `: ${text.number}`] as ['number', string]] : []),
        ...(text.access ? [['server', text.access.server], ['username', text.access.username], ['password', text.access.password]] as Array<['server' | 'username' | 'password', string]> : []),
        ['grantedOn', text.grantedOn],
        ['grantedBy', text.grantedBy],
    ];
    const lines = entries.map(([name, value]) => ({ name, value, size: fittingSize(SLOTS[name].bold ? bold : regular, value, SLOTS[name]) }));
    if (lines.some((line) => line.size === null)) return 'TEXT_TOO_LONG';
    const signature = text.signaturePng ? await doc.embedPng(text.signaturePng) : null;

    const draw = new CellPainter(page, display.toPdf);
    for (const { name, value, size } of lines) {
        const slot = SLOTS[name];
        const cell = read.cells[name]!;
        if (slot.cover) draw.cover(cell, slot.cover, paperColor(position[name]?.paper)!);
        draw.text(cell, slot, value, size!, slot.bold ? bold : regular);
    }
    if (signature) draw.image(read.cells.signature!, signature);
    else draw.text(read.cells.signature!, { x: 15, y: 9, right: 155, size: 7, bold: true }, UNVERIFIED_SIGNATURE, 7, bold, VERIFIED_INK);

    // A form scanned upside down or sideways is shown upright.
    const quarter = Math.round(read.angle / 90) * 90;
    if (quarter) page.setRotation(degrees((((display.rotation - quarter) % 360) + 360) % 360));
    return null;
}

/** The slot's size, or smaller down to 6 pt; null when even that does not fit. */
function fittingSize(font: PDFFont, value: string, slot: Slot): number | null {
    const width = slot.right - slot.x;
    const size = Math.min(slot.size, (slot.size * width) / Math.max(font.widthOfTextAtSize(value, slot.size), 1));
    return size < MIN_FONT ? null : size;
}

/** Draws in the cell's own points: x along the text, y down, wherever and however tilted the cell is on the page. */
class CellPainter {
    constructor(private readonly page: PDFPage, private readonly toPdf: (p: Point) => Point) {}

    private at(cell: Cell, x: number, y: number): Point {
        const [u, v] = [x / cell.width, y / cell.height];
        const [a, b, c, d] = cell.quad;
        const blend = (i: 0 | 1): number => (a[i] * (1 - u) + b[i] * u) * (1 - v) + (d[i] * (1 - u) + c[i] * u) * v;
        return this.toPdf([blend(0), blend(1)]);
    }

    /** Runs `fn` with the origin at (x, y) of the cell, x along the text and y up. */
    private inside(cell: Cell, x: number, y: number, fn: () => void): void {
        const o = this.at(cell, x, y);
        const right = this.at(cell, x + 1, y);
        const down = this.at(cell, x, y + 1);
        this.page.pushOperators(pushGraphicsState(), concatTransformationMatrix(right[0] - o[0], right[1] - o[1], o[0] - down[0], o[1] - down[1], o[0], o[1]));
        fn();
        this.page.pushOperators(popGraphicsState());
    }

    cover(cell: Cell, area: { left: number; right: number; inset: number }, color: [number, number, number]): void {
        const bottom = cell.height - area.inset;
        const [first, ...rest] = [[area.left, area.inset], [area.right, area.inset], [area.right, bottom], [area.left, bottom]].map(([x, y]) => this.at(cell, x, y));
        this.page.pushOperators(
            pushGraphicsState(), setFillingRgbColor(...color), moveTo(first[0], first[1]), ...rest.map((p) => lineTo(p[0], p[1])), closePath(), fill(), popGraphicsState(),
        );
    }

    text(cell: Cell, slot: Slot, value: string, size: number, font: PDFFont, color = INK): void {
        // A smaller line stays on the baseline of the normal size.
        this.inside(cell, slot.x, slot.y, () => this.page.drawText(value, { x: 0, y: -slot.size * ASCENT, size, font, color }));
    }

    image(cell: Cell, image: PDFImage): void {
        const { width, height } = image.scaleToFit(SIGNATURE_BOX.width, SIGNATURE_BOX.height);
        this.inside(cell, (cell.width - width) / 2, (cell.height + height) / 2, () => this.page.drawImage(image, { x: 0, y: 0, width, height }));
    }
}

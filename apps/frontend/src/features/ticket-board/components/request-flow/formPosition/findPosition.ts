import {
    crossing, distance, fitAffine, inkOf, lerp, lineSupport, mapUnitSquare, shapes, snapEdge, snapQuad, type Edge, type Ink, type Point, type Quad,
} from './lines';

/** A page as pixels: RGBA, row by row, as a canvas gives them. */
export interface PageImage { data: Uint8ClampedArray; width: number; height: number }

/** Mirrors the backend's `CellPosition`: corners as fractions of the page, and the colour of the bare paper there. */
export interface CellPosition { quad: number[]; paper: string }
export interface FormCells {
    number?: CellPosition; server: CellPosition; username: CellPosition; password: CellPosition;
    grantedOn: CellPosition; grantedBy: CellPosition; signature: CellPosition;
}

/*
 * The printed form, in points (1/72 inch). The PEMOHON table is 525 wide with a line down its middle; the header is
 * 48 high and ends 30 above the table; ICT's three boxes are 160 wide, stacked at 0, 16 and 32.
 */
const TABLE_WIDTH = 525;
const HALF = TABLE_WIDTH / 2;
const HEADER = { height: 48, gap: 30, numberFrom: 380 / 525, numberWidth: 145, numberHeight: 12 };
const BOX = { width: 160, tops: [0, 16, 32], heights: [13, 13, 26], toRightColumn: 272.5 };
const MIN_BOX_BELOW_TABLE = 300;

/** Below these the lines are too weak to trust; the document then becomes two pages (measured, see the PR). */
const MIN = { table: 0.75, middle: 0.8, row: 0.8, box: 0.7, header: 0.7 };
/** The header has these two columns and no middle line: a table with them is the header, not PEMOHON. */
const HEADER_COLUMNS = [0.162, 0.724];
const MAX_CORNER_ERROR = 1.2;

interface Table {
    quad: Quad;
    /** Unit square to pixels. */
    at: (u: number, v: number) => Point;
    /** The lines between the rows, as fractions of the height. */
    rows: number[];
    /** The middle line over the first three rows; null when only the first row has one (forms without access data). */
    middle: Edge | null;
    support: number;
    pxPerPoint: number;
}

const grayOf = ({ data, width, height }: PageImage): Uint8Array => {
    const gray = new Uint8Array(width * height);
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
    return gray;
};

/** Heights (0-1) of the lines that cross the right half of the table. */
function rowLines(ink: Ink, at: Table['at'], points: number): number[] {
    const n = Math.round(points * 4);
    const support = Array.from({ length: n + 1 }, (_, i) => lineSupport(ink, at(0.505, i / n), at(0.995, i / n), 1));
    const rows: number[] = [];
    for (let i = 32; i < n - 32; i++) {
        if (support[i] <= MIN.row || support[i] !== Math.max(...support.slice(i - 20, i + 21))) continue;
        let last = i;
        while (support[last + 1] === support[i]) last++;
        rows.push((i + last) / 2 / n);
        i = last + 20;
    }
    return rows;
}

/** The middle line: over three rows on a VPN form, only beside "Nama" on the others. Null when it is neither. */
function middleLine(ink: Ink, at: Table['at'], rows: number[], pxPerPoint: number, withAccess: boolean): { line: Edge | null; support: number } | null {
    const reach = Math.max(4, pxPerPoint * 5);
    const line = snapEdge(ink, at(0.5, 0), at(0.5, rows[2]), reach);
    if (line.support >= MIN.middle) return { line, support: line.support };
    if (withAccess) return null;
    const first = snapEdge(ink, at(0.5, 0), at(0.5, rows[0]), reach);
    return first.support >= MIN.middle ? { line: null, support: first.support } : null;
}

function findTable(ink: Ink, candidates: Quad[], withAccess: boolean): Table | null {
    let best: Table | null = null;
    for (const corners of candidates) {
        const width = distance(corners[0], corners[1]);
        const height = distance(corners[0], corners[3]);
        if (width < ink.width * 0.35 || height < width * 0.07 || height > width * 0.3) continue;
        const { quad, support } = snapQuad(ink, corners, Math.max(5, width * 0.012));
        const at = mapUnitSquare(quad);
        const rows = rowLines(ink, at, (distance(quad[0], quad[3]) / distance(quad[0], quad[1])) * TABLE_WIDTH);
        if (rows.length < 3 || rows.length > 4) continue;
        const pxPerPoint = width / TABLE_WIDTH;
        const middle = middleLine(ink, at, rows, pxPerPoint, withAccess);
        if (!middle || HEADER_COLUMNS.some((u) => lineSupport(ink, at(u, 0.02), at(u, 0.98)) > 0.7)) continue;
        const weakest = Math.min(support, middle.support);
        if (weakest >= MIN.table && weakest > (best?.support ?? 0)) best = { quad, at, rows, middle: middle.line, support: weakest, pxPerPoint };
    }
    return best;
}

/** Row `index` (1 = IP Server) of the right half. The middle line corrects paper that is not perfectly flat. */
function accessCell(table: Table, index: number): Quad {
    const { at, rows, middle, quad } = table;
    const [top, bottom] = [rows[index - 1], rows[index] ?? 1];
    const centre = (top + bottom) / 2;
    const side = distance(quad[0], quad[1]);
    const ux: Point = [(quad[1][0] - quad[0][0]) / side, (quad[1][1] - quad[0][1]) / side];
    const expected = at(0.5, centre);
    const seen = middle ? lerp(middle.from, middle.to, centre / rows[2]) : expected;
    const drift = (seen[0] - expected[0]) * ux[0] + (seen[1] - expected[1]) * ux[1];
    const corner = (x: number, v: number): Point => {
        const [px, py] = at(0.5 + x / TABLE_WIDTH, v);
        const shift = drift * (1 - x / HALF);
        return [px + ux[0] * shift, py + ux[1] * shift];
    };
    return [corner(0, top), corner(HALF, top), corner(HALF, bottom), corner(0, bottom)];
}

interface BoxStack { quads: Quad[]; weakest: number; average: number }

/** Any one of ICT's six boxes tells where the left three must be; the lines decide whether they are. */
function stacksFrom(ink: Ink, table: Table, corners: Quad): BoxStack[] {
    const { quad, pxPerPoint } = table;
    const across: Point = [(quad[1][0] - quad[0][0]) / TABLE_WIDTH, (quad[1][1] - quad[0][1]) / TABLE_WIDTH];
    const scale = across[0] ** 2 + across[1] ** 2;
    const from: Point = [corners[0][0] - quad[0][0], corners[0][1] - quad[0][1]];
    const x = (from[0] * across[0] + from[1] * across[1]) / scale;
    const y = (-from[0] * across[1] + from[1] * across[0]) / scale;
    const width = distance(corners[0], corners[1]) / pxPerPoint;
    const height = distance(corners[0], corners[3]) / pxPerPoint;
    if (width < 125 || width > 200 || height < 9 || height > 34 || y < MIN_BOX_BELOW_TABLE) return [];

    const isSignature = height / width > 0.12;
    const isLeft = x < 220;
    const vx: Point = [(corners[1][0] - corners[0][0]) / BOX.width, (corners[1][1] - corners[0][1]) / BOX.width];
    const down = isSignature
        ? [(corners[3][0] - corners[0][0]) / 26, (corners[3][1] - corners[0][1]) / 26]
        : [quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]].map((v) => (v / distance(quad[0], quad[3])) * Math.hypot(...vx));
    const at = (px: number, py: number): Point => [corners[0][0] + vx[0] * px + down[0] * py, corners[0][1] + vx[1] * px + down[1] * py];
    const left = isLeft ? 0 : -BOX.toRightColumn;
    const reach = Math.max(4, pxPerPoint * (isLeft ? 2.2 : 5));

    return (isSignature ? [-32] : [0, -16]).flatMap((top) => {
        const boxes = BOX.tops.map((offset, i) => {
            const [y0, y1] = [top + offset, top + offset + BOX.heights[i]];
            return snapQuad(ink, [at(left, y0), at(left + BOX.width, y0), at(left + BOX.width, y1), at(left, y1)], reach);
        });
        const rightShape = boxes.every(({ quad: q }, i) => {
            const ratio = distance(q[0], q[3]) / distance(q[0], q[1]) / (BOX.heights[i] / BOX.width);
            return ratio > 0.72 && ratio < 1.38;
        });
        if (!rightShape) return [];
        const supports = boxes.map((b) => b.support);
        return [{ quads: boxes.map((b) => b.quad), weakest: Math.min(...supports), average: supports.reduce((a, b) => a + b, 0) / supports.length }];
    });
}

/** ICT's three boxes on the left. One flat stack is fitted through their corners, so a signature over one corner does no harm. */
function findBoxes(ink: Ink, table: Table, candidates: Quad[]): Quad[] | null {
    const best = candidates.flatMap((corners) => stacksFrom(ink, table, corners))
        .reduce<BoxStack | null>((top, s) => (!top || s.average > top.average ? s : top), null);
    if (!best || best.weakest < MIN.box) return null;
    const printed = BOX.tops.map((top, i): Quad => [[0, top], [BOX.width, top], [BOX.width, top + BOX.heights[i]], [0, top + BOX.heights[i]]]);
    let pairs = printed.flatMap((quad, i) => quad.map((p, k) => [p, best.quads[i][k]] as const));
    let toPage = fitAffine(pairs);
    const error = (pair: readonly [Point, Point]): number => distance(toPage(pair[0]), pair[1]) / table.pxPerPoint;
    while (pairs.length > 7) {
        const worst = pairs.reduce((a, b) => (error(b) > error(a) ? b : a));
        if (error(worst) < 0.8) break;
        pairs = pairs.filter((pair) => pair !== worst);
        toPage = fitAffine(pairs);
    }
    if (Math.max(...pairs.map(error)) > MAX_CORNER_ERROR) return null;
    return printed.map((quad) => quad.map(toPage) as unknown as Quad);
}

/** "Dokumen No.", the top right cell of the header above the table; null when the header is cut off or unclear. */
function findNumber(ink: Ink, table: Table): Quad | null {
    const { quad: [tl, tr, br, bl], pxPerPoint } = table;
    const upFrom = (from: Point, to: Point) => (points: number): Point => lerp(from, to, 1 + (points * pxPerPoint) / distance(from, to));
    const [left, right] = [upFrom(bl, tl), upFrom(br, tr)];
    const guess: Quad = [left(HEADER.gap + HEADER.height), right(HEADER.gap + HEADER.height), right(HEADER.gap), left(HEADER.gap)];
    if (guess.some(([x, y]) => x < 0 || y < 0 || x >= ink.width || y >= ink.height)) return null;

    const header = snapQuad(ink, guess, Math.max(5, pxPerPoint * 9));
    const at = mapUnitSquare(header.quad);
    const reach = Math.max(3, pxPerPoint * 3);
    const column = snapEdge(ink, at(HEADER.numberFrom, 0), at(HEADER.numberFrom, 1), reach);
    const under = snapEdge(ink, at(HEADER.numberFrom, 0.25), at(1, 0.25), reach);
    if (Math.min(header.support, column.support, under.support) < MIN.header) return null;
    const top = { from: header.quad[0], to: header.quad[1] };
    const side = { from: header.quad[1], to: header.quad[2] };
    const cell: Quad = [crossing(column, top), header.quad[1], crossing(side, under), crossing(column, under)];
    const width = distance(cell[0], cell[1]) / pxPerPoint;
    const height = (distance(cell[0], cell[3]) + distance(cell[1], cell[2])) / 2 / pxPerPoint;
    return Math.abs(width - HEADER.numberWidth) <= 6 && Math.abs(height - HEADER.numberHeight) <= 1.5 ? cell : null;
}

type FoundQuads = Record<Exclude<keyof FormCells, 'number'>, Quad> & { number: Quad | null };

function findQuads(gray: Uint8Array, width: number, height: number, withAccess: boolean): FoundQuads | null {
    const ink = inkOf(gray, width, height);
    const candidates = shapes(ink, width * 0.12);
    const table = findTable(ink, candidates, withAccess);
    const boxes = table && findBoxes(ink, table, candidates);
    if (!table || !boxes) return null;
    return {
        server: accessCell(table, 1), username: accessCell(table, 2), password: accessCell(table, 3),
        grantedOn: boxes[0], grantedBy: boxes[1], signature: boxes[2], number: findNumber(ink, table),
    };
}

const PAPER_SAMPLES = 60;
/** A light percentile, not the average: the cell already holds text, and its average is grey. */
const PAPER_PERCENTILE = 0.8;

function paperColour({ data, width, height }: PageImage, [a, b, c, d]: Quad): string {
    const channels: number[][] = [[], [], []];
    for (let i = 0; i < PAPER_SAMPLES; i++) {
        const [x, y] = lerp(lerp(a, d, 0.5), lerp(b, c, 0.5), 0.6 + (0.35 * i) / (PAPER_SAMPLES - 1));
        const offset = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4;
        channels.forEach((values, k) => values.push(data[offset + k]));
    }
    return `#${channels.map((values) => values.sort((p, q) => p - q)[Math.floor(PAPER_SAMPLES * PAPER_PERCENTILE)].toString(16).padStart(2, '0')).join('')}`;
}

/** The page read as if turned: the turned gray image, and the way back to a point on the page itself. */
type Turn = (gray: Uint8Array, width: number, height: number) => { gray: Uint8Array; width: number; height: number; back: (p: Point) => Point };

const upright: Turn = (gray, width, height) => ({ gray, width, height, back: (p) => p });
const upsideDown: Turn = (gray, width, height) => ({ gray: Uint8Array.from(gray).reverse(), width, height, back: ([x, y]) => [width - 1 - x, height - 1 - y] });
const sideways = (clockwise: boolean): Turn => (gray, width, height) => {
    const turned = new Uint8Array(gray.length);
    for (let y = 0; y < width; y++) {
        for (let x = 0; x < height; x++) turned[y * height + x] = clockwise ? gray[(height - 1 - x) * width + y] : gray[x * width + (width - 1 - y)];
    }
    return { gray: turned, width: height, height: width, back: ([x, y]) => (clockwise ? [y, height - 1 - x] : [width - 1 - y, x]) };
};
const PORTRAIT_TURNS = [upright, upsideDown];
const LANDSCAPE_TURNS = [sideways(true), sideways(false)];

/**
 * Where the cells of our form are on one scanned page, read from its printed lines; null when they are not clear enough
 * (too crooked, cut off, folded, or another paper). `withAccess`: the form has IP Server, Username and Password rows
 * (VPN). It never guesses: the server checks the numbers again and falls back to two pages.
 */
export function findFormCells(image: PageImage, withAccess: boolean): FormCells | null {
    const { width, height } = image;
    const gray = grayOf(image);
    for (const turn of width > height ? LANDSCAPE_TURNS : PORTRAIT_TURNS) {
        const page = turn(gray, width, height);
        const quads = findQuads(page.gray, page.width, page.height, withAccess);
        if (!quads) continue;
        const cell = (quad: Quad): CellPosition => {
            const onPage = quad.map(page.back) as unknown as Quad;
            return { quad: onPage.flatMap(([x, y]) => [(x + 0.5) / width, (y + 0.5) / height]), paper: paperColour(image, onPage) };
        };
        const { number, ...rest } = quads;
        const cells = Object.fromEntries(Object.entries(rest).map(([name, quad]) => [name, cell(quad)])) as unknown as FormCells;
        return number ? { ...cells, number: cell(number) } : cells;
    }
    return null;
}

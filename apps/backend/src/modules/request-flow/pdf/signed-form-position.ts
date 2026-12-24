/**
 * Where the cells of the paper form are on a signed scan. The browser finds them from the table lines; the server
 * checks the numbers again here before anything is printed. All sizes below are points on the original A4 form.
 */
export type Point = readonly [number, number];
/** Top-left, top-right, bottom-right, bottom-left, as the form reads. */
export type Quad = readonly [Point, Point, Point, Point];

/**
 * `quad`: x1,y1..x4,y4 as fractions (0-1) of the page as displayed, from its top-left. `paper`: colour of the bare paper there
 * (take a light percentile, not the average: the cell already holds text). */
export interface CellPosition { quad: number[]; paper?: string }

export interface SignedFormPosition {
    /** 0-based page of the signed form that holds the cells. */
    page: number;
    /** The "Dokumen No." cell in the header; absent when the header is cut off. */
    number?: CellPosition;
    server: CellPosition;
    username: CellPosition;
    password: CellPosition;
    grantedOn: CellPosition;
    grantedBy: CellPosition;
    signature: CellPosition;
}

export type CellName = Exclude<keyof SignedFormPosition, 'page'>;

/** Printed size of each cell; an access cell can be taller when a name beside it wraps. */
export const CELL_SIZE: Record<CellName, { width: number; height: number }> = {
    number: { width: 145, height: 12 },
    server: { width: 262.5, height: 14 },
    username: { width: 262.5, height: 14 },
    password: { width: 262.5, height: 14 },
    grantedOn: { width: 160, height: 13 },
    grantedBy: { width: 160, height: 13 },
    signature: { width: 160, height: 26 },
};
const ACCESS_CELLS: readonly CellName[] = ['server', 'username', 'password'];
const REQUIRED: readonly CellName[] = ['server', 'username', 'password', 'grantedOn', 'grantedBy', 'signature'];

export const MAX_TILT_DEG = 6;
export const MAX_SCALE_RATIO = 1.1;
const MAX_ANGLE_SPREAD_DEG = 3;
const MAX_SKEW_DEG = 8;
const MAX_ACCESS_ROW = 48;
const HEIGHT_TOLERANCE = 0.3;
const GAP_TOLERANCE = 3;
/** ICT's boxes sit under the terms and signatures, far below the applicant table. */
const MIN_ICT_DISTANCE = 200;
const MIN_PAPER_LUMINANCE = 110;

export type PositionProblem = 'TILT' | 'PERSPECTIVE' | 'POSITION_INVALID';

export interface PageSize { width: number; height: number }
export interface Cell { quad: Quad; width: number; height: number }

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const len = (v: Point): number => Math.hypot(v[0], v[1]);
const mid = (a: number, b: number): number => (a + b) / 2;
const degrees = (v: Point): number => (Math.atan2(v[1], v[0]) * 180) / Math.PI;
/** Signed difference to the nearest quarter turn, -45..45. */
const offQuarter = (deg: number): number => deg - Math.round(deg / 90) * 90;
const angleBetween = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

function toQuad(cell: CellPosition | undefined, size: PageSize): Quad | null {
    const n = cell?.quad;
    if (!Array.isArray(n) || n.length !== 8 || n.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) return null;
    const at = (i: number): Point => [n[i * 2] * size.width, n[i * 2 + 1] * size.height];
    return [at(0), at(1), at(2), at(3)];
}

/** Scale (page units per form point) and tilt of a cell whose printed width is known. */
function measure(quad: Quad, width: number): { scale: number; angle: number; height: number; skew: number; square: boolean } {
    const top = sub(quad[1], quad[0]);
    const left = sub(quad[3], quad[0]);
    const scale = mid(len(top), len(sub(quad[2], quad[3]))) / width;
    const height = mid(len(left), len(sub(quad[2], quad[1]))) / scale;
    const skew = Math.abs(angleBetween(degrees(left), degrees(top)) - 90);
    // Clockwise on screen (y down): a mirrored or self-crossing quad is refused.
    const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
    const square = [0, 1, 2, 3].every((i) => cross(sub(quad[(i + 1) % 4], quad[i]), sub(quad[(i + 2) % 4], quad[(i + 1) % 4])) > 0);
    return { scale, angle: degrees(top), height, skew, square };
}

/**
 * Turns the browser's numbers into cells on a page of `size`, or says why they cannot be used. Anything odd (outside
 * the page, wrong size, wrong order) means the text could land on the wrong row, so the caller makes two pages.
 */
export function readPosition(position: SignedFormPosition, size: PageSize): { cells: Partial<Record<CellName, Cell>>; angle: number } | PositionProblem {
    const names: CellName[] = [...REQUIRED, ...(position.number ? ['number' as const] : [])];
    const cells: Partial<Record<CellName, Cell>> = {};
    const scales: number[] = [];
    const angles: number[] = [];
    for (const name of names) {
        const quad = toQuad(position[name], size);
        if (!quad) return 'POSITION_INVALID';
        const expected = CELL_SIZE[name];
        const m = measure(quad, expected.width);
        if (!m.square || !Number.isFinite(m.scale) || m.scale <= 0 || !paperColor(position[name]?.paper)) return 'POSITION_INVALID';
        if (Math.abs(offQuarter(m.angle)) > MAX_TILT_DEG) return 'TILT';
        const tallest = ACCESS_CELLS.includes(name) ? MAX_ACCESS_ROW : expected.height * (1 + HEIGHT_TOLERANCE);
        if (m.height < expected.height * (1 - HEIGHT_TOLERANCE) || m.height > tallest || m.skew > MAX_SKEW_DEG) return 'POSITION_INVALID';
        cells[name] = { quad, width: expected.width, height: ACCESS_CELLS.includes(name) ? m.height : expected.height };
        scales.push(m.scale);
        angles.push(m.angle);
    }
    if (Math.max(...scales) / Math.min(...scales) > MAX_SCALE_RATIO) return 'PERSPECTIVE';
    if (angles.some((a) => angleBetween(a, angles[0]) > MAX_ANGLE_SPREAD_DEG)) return 'POSITION_INVALID';
    if (!inFormOrder(cells as Record<CellName, Cell>, scales.reduce((a, b) => a + b, 0) / scales.length, angles[0])) return 'POSITION_INVALID';
    return { cells, angle: angles[0] };
}

/** The cells must sit where the form puts them: three rows on top of each other, ICT's boxes stacked well below. */
function inFormOrder(cells: Record<CellName, Cell>, scale: number, angle: number): boolean {
    const rad = (angle * Math.PI) / 180;
    /** Offset from one corner to another in form points: [along the text, down the page]. */
    const offset = (from: Point, to: Point): Point => {
        const [dx, dy] = sub(to, from);
        return [(dx * Math.cos(rad) + dy * Math.sin(rad)) / scale, (-dx * Math.sin(rad) + dy * Math.cos(rad)) / scale];
    };
    const near = (value: number, wanted: number, tolerance: number): boolean => Math.abs(value - wanted) <= tolerance;
    const touches = (upper: Cell, lower: Cell): boolean => {
        const [x, y] = offset(upper.quad[3], lower.quad[0]);
        return near(x, 0, GAP_TOLERANCE) && near(y, 0, GAP_TOLERANCE);
    };
    if (!touches(cells.server, cells.username) || !touches(cells.username, cells.password)) return false;

    const [byX, byY] = offset(cells.grantedOn.quad[0], cells.grantedBy.quad[0]);
    const [signX, signY] = offset(cells.grantedOn.quad[0], cells.signature.quad[0]);
    if (!near(byX, 0, GAP_TOLERANCE) || !near(byY, 16, GAP_TOLERANCE) || !near(signX, 0, GAP_TOLERANCE) || !near(signY, 32, GAP_TOLERANCE)) return false;
    // Left of the page centre, where "Akses Dibuat Pada" is; the box on the right is "Akses Dihapus Pada".
    const [ictX, ictY] = offset(cells.password.quad[3], cells.grantedOn.quad[0]);
    if (ictY < MIN_ICT_DISTANCE || ictX > -100) return false;

    if (!cells.number) return true;
    const [numberX, numberY] = offset(cells.number.quad[0], cells.server.quad[0]);
    return near(numberX, -117.5, 12) && numberY > 85 && numberY < 140;
}

/** `#rrggbb` as 0-1 channels (white when not given); null for something too dark to be paper. */
export function paperColor(hex: string | undefined): [number, number, number] | null {
    if (!hex) return [1, 1, 1];
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b < MIN_PAPER_LUMINANCE ? null : [r / 255, g / 255, b / 255];
}

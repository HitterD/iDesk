/** Small geometry and line-following helpers for finding the printed table of a scanned form. No library: pixels in, numbers out. */
export type Point = readonly [number, number];
/** Top-left, top-right, bottom-right, bottom-left, as the form reads. */
export type Quad = readonly [Point, Point, Point, Point];
/** 1 = darker than its surroundings (ink), row by row. */
export interface Ink { bits: Uint8Array; width: number; height: number }
export interface Edge { from: Point; to: Point; /** Share of the edge that really has a line under it, 0-1. */ support: number }

export const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const WINDOW = 14;
const DARKER_BY = 14;

/** Ink where a pixel is clearly darker than the average around it, so shadows and grey paper do not matter. */
export function inkOf(gray: Uint8Array, width: number, height: number): Ink {
    const stride = width + 1;
    const sum = new Float64Array(stride * (height + 1));
    for (let y = 0; y < height; y++) {
        let row = 0;
        for (let x = 0; x < width; x++) {
            row += gray[y * width + x];
            sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
        }
    }
    const bits = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        const top = Math.max(0, y - WINDOW);
        const bottom = Math.min(height, y + WINDOW + 1);
        for (let x = 0; x < width; x++) {
            const left = Math.max(0, x - WINDOW);
            const right = Math.min(width, x + WINDOW + 1);
            const total = sum[bottom * stride + right] - sum[top * stride + right] - sum[bottom * stride + left] + sum[top * stride + left];
            bits[y * width + x] = gray[y * width + x] < total / ((bottom - top) * (right - left)) - DARKER_BY ? 1 : 0;
        }
    }
    return { bits, width, height };
}

/** Grows the ink by one pixel, so a hairline broken by noise stays one shape. */
function thicken({ bits, width, height }: Ink): Uint8Array {
    const out = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            if (bits[i] || bits[i - 1] || bits[i + 1] || bits[i - width] || bits[i + width]) out[i] = 1;
        }
    }
    return out;
}

const SEEN = 2;

/** The outermost corners of every connected shape at least `minWidth` wide: a table or box is one shape. */
export function shapes(ink: Ink, minWidth: number): Quad[] {
    const { width, height } = ink;
    const map = thicken(ink);
    const stack = new Int32Array(width * height);
    const found: Quad[] = [];
    for (let start = 0; start < map.length; start++) {
        if (map[start] !== 1) continue;
        const shape = follow(map, width, height, stack, start);
        if (shape.width >= minWidth) found.push(shape.corners);
    }
    return found;
}

function follow(map: Uint8Array, width: number, height: number, stack: Int32Array, start: number): { corners: Quad; width: number } {
    let depth = 0;
    stack[depth++] = start;
    map[start] = SEEN;
    let [minSum, maxSum, minDiff, maxDiff, minX, maxX] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    let [tl, tr, br, bl]: Point[] = [[0, 0], [0, 0], [0, 0], [0, 0]];
    while (depth > 0) {
        const i = stack[--depth];
        const x = i % width;
        const y = (i - x) / width;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (x + y < minSum) { minSum = x + y; tl = [x, y]; }
        if (x + y > maxSum) { maxSum = x + y; br = [x, y]; }
        if (x - y < minDiff) { minDiff = x - y; bl = [x, y]; }
        if (x - y > maxDiff) { maxDiff = x - y; tr = [x, y]; }
        for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
            for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
                const n = ny * width + nx;
                if (map[n] !== 1) continue;
                map[n] = SEEN;
                stack[depth++] = n;
            }
        }
    }
    return { corners: [tl, tr, br, bl], width: maxX - minX };
}

const isInk = (ink: Ink, x: number, y: number): boolean => x >= 0 && y >= 0 && x < ink.width && y < ink.height && ink.bits[y * ink.width + x] === 1;
/** Samples run from 2% to 98% of an edge: the corners belong to two lines. */
const along = (i: number, n: number): number => 0.02 + (0.96 * i) / (n - 1);
const normalOf = (a: Point, b: Point): Point => { const l = distance(a, b); return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };

const THICKEST_LINE = 7;
const ON_LINE = 1.6;
type Hits = Array<{ t: number; at: number[] }>;

/** For samples along from-to: how far from it (across, in px) thin dark strokes lie. */
function strokesNear(ink: Ink, from: Point, to: Point, reach: number): Hits {
    const n = Math.max(20, Math.min(160, Math.floor(distance(from, to) / 3)));
    const [nx, ny] = normalOf(from, to);
    return Array.from({ length: n }, (_, i) => {
        const t = along(i, n);
        const c = lerp(from, to, t);
        const at: number[] = [];
        let run: number | null = null;
        for (let k = -reach; k <= reach; k++) {
            if (isInk(ink, Math.round(c[0] + nx * k), Math.round(c[1] + ny * k))) run ??= k;
            else if (run !== null) {
                if (k - run <= THICKEST_LINE) at.push((run + k - 1) / 2);
                run = null;
            }
        }
        return { t, at };
    });
}

/** The straight line most samples agree on (offset = shift + slope * t); lines close to the guess win a tie. */
function agreeOnLine(hits: Hits, reach: number): { shift: number; slope: number } | null {
    const n = hits.length;
    const step = Math.ceil(n / 14);
    let best: { shift: number; slope: number; votes: number } | null = null;
    for (let i = 0; i < n; i += step) {
        for (let j = i + Math.ceil(n / 3); j < n; j += step) {
            for (const u of hits[i].at) {
                for (const v of hits[j].at) {
                    const slope = (v - u) / (hits[j].t - hits[i].t);
                    const shift = u - slope * hits[i].t;
                    const votes = hits.filter((h) => h.at.some((k) => Math.abs(k - shift - slope * h.t) < ON_LINE)).length
                        - (Math.abs(shift + slope / 2) / reach) * n * 0.06;
                    if (votes > (best?.votes ?? 0)) best = { shift, slope, votes };
                }
            }
        }
    }
    return best;
}

/** Moves a guessed edge onto the printed line next to it (least squares over the samples that agree). */
export function snapEdge(ink: Ink, from: Point, to: Point, reachPx: number): Edge {
    const reach = Math.ceil(reachPx);
    const hits = strokesNear(ink, from, to, reach);
    const line = agreeOnLine(hits, reach);
    const near = line ? hits.flatMap(({ t, at }) => {
        const k = at.find((value) => Math.abs(value - line.shift - line.slope * t) < ON_LINE);
        return k === undefined ? [] : [[t, k] as const];
    }) : [];
    if (near.length < 2) return { from, to, support: 0 };
    const count = near.length;
    const sum = near.reduce((s, [t, k]) => ({ t: s.t + t, tt: s.tt + t * t, k: s.k + k, tk: s.tk + t * k }), { t: 0, tt: 0, k: 0, tk: 0 });
    const slope = (count * sum.tk - sum.t * sum.k) / (count * sum.tt - sum.t * sum.t);
    const shift = (sum.k - slope * sum.t) / count;
    const [nx, ny] = normalOf(from, to);
    return {
        from: [from[0] + nx * shift, from[1] + ny * shift],
        to: [to[0] + nx * (shift + slope), to[1] + ny * (shift + slope)],
        support: count / hits.length,
    };
}

export function crossing(a: Pick<Edge, 'from' | 'to'>, b: Pick<Edge, 'from' | 'to'>): Point {
    const [[x1, y1], [x2, y2], [x3, y3], [x4, y4]] = [a.from, a.to, b.from, b.to];
    const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    const p = x1 * y2 - y1 * x2;
    const q = x3 * y4 - y3 * x4;
    return [(p * (x3 - x4) - (x1 - x2) * q) / d, (p * (y3 - y4) - (y1 - y2) * q) / d];
}

/** A guessed box moved onto its four printed sides; `support` is that of the weakest side. */
export function snapQuad(ink: Ink, guess: Quad, reach: number): { quad: Quad; support: number } {
    const [top, right, bottom, left] = [0, 1, 2, 3].map((i) => snapEdge(ink, guess[i], guess[(i + 1) % 4], reach));
    return {
        quad: [crossing(left, top), crossing(top, right), crossing(right, bottom), crossing(bottom, left)],
        support: Math.min(top.support, right.support, bottom.support, left.support),
    };
}

const LINE_SAMPLES = 80;

/** Share of from-to that has ink within `reach` px. */
export function lineSupport(ink: Ink, from: Point, to: Point, reach = 2): number {
    const [nx, ny] = normalOf(from, to);
    let hits = 0;
    for (let i = 0; i < LINE_SAMPLES; i++) {
        const [x, y] = lerp(from, to, along(i, LINE_SAMPLES));
        for (let k = -reach; k <= reach; k++) {
            if (isInk(ink, Math.round(x + nx * k), Math.round(y + ny * k))) { hits++; break; }
        }
    }
    return hits / LINE_SAMPLES;
}

/** Maps the unit square (u right, v down) onto a quad, perspective included. */
export function mapUnitSquare([p0, p1, p2, p3]: Quad): (u: number, v: number) => Point {
    const [dx1, dy1] = [p1[0] - p2[0], p1[1] - p2[1]];
    const [dx2, dy2] = [p3[0] - p2[0], p3[1] - p2[1]];
    const [sx, sy] = [p0[0] - p1[0] + p2[0] - p3[0], p0[1] - p1[1] + p2[1] - p3[1]];
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / det;
    const h = (dx1 * sy - sx * dy1) / det;
    const row = (i: 0 | 1): [number, number, number] => [p1[i] - p0[i] + g * p1[i], p3[i] - p0[i] + h * p3[i], p0[i]];
    const [a, b] = [row(0), row(1)];
    return (u, v) => {
        const w = g * u + h * v + 1;
        return [(a[0] * u + a[1] * v + a[2]) / w, (b[0] * u + b[1] * v + b[2]) / w];
    };
}

/** Best affine map from form points to pixels (least squares over the given pairs). */
export function fitAffine(pairs: ReadonlyArray<readonly [Point, Point]>): (p: Point) => Point {
    let [n, sx, sy, sxx, sxy, syy] = [0, 0, 0, 0, 0, 0];
    const target = [[0, 0, 0], [0, 0, 0]];
    for (const [[x, y], to] of pairs) {
        n += 1; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
        for (const i of [0, 1]) { target[i][0] += x * to[i]; target[i][1] += y * to[i]; target[i][2] += to[i]; }
    }
    const det = sxx * (syy * n - sy * sy) - sxy * (sxy * n - sy * sx) + sx * (sxy * sy - syy * sx);
    const [first, second] = target.map(([tx, ty, t]) => [
        (tx * (syy * n - sy * sy) - sxy * (ty * n - sy * t) + sx * (ty * sy - syy * t)) / det,
        (sxx * (ty * n - t * sy) - tx * (sxy * n - sy * sx) + sx * (sxy * t - ty * sx)) / det,
        (sxx * (syy * t - sy * ty) - sxy * (sxy * t - ty * sx) + tx * (sxy * sy - syy * sx)) / det,
    ]);
    return ([x, y]) => [first[0] * x + first[1] * y + first[2], second[0] * x + second[1] * y + second[2]];
}

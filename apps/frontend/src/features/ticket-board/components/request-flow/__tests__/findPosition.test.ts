import { describe, expect, it } from 'vitest';
import { findFormCells, type FormCells, type PageImage } from '../formPosition/findPosition';

/** The printed lines of F-ICT-04 in points (backend `eform-pdf.service.ts`), drawn as pixels: A4 at 200 dpi. */
const A4 = { width: 595.28, height: 841.89 };
const PX = 200 / 72;
type Line = [number, number, number, number];
const box = (x: number, y: number, w: number, h: number): Line[] => [[x, y, x + w, y], [x + w, y, x + w, y + h], [x, y + h, x + w, y + h], [x, y, x, y + h]];
const TABLE = 110;
const ICT = 560;
const ROW = 14.25;

function formLines(kind: 'VPN' | 'OTHER'): Line[] {
    const rows = [1, 2, 3, 4].map((i): Line => [35, TABLE + i * ROW, 560, TABLE + i * ROW]);
    return [
        ...box(35, 32, 525, 48), [120, 32, 120, 80], [415, 32, 415, 80], ...[1, 2, 3].map((i): Line => [415, 32 + i * 12, 560, 32 + i * 12]),
        ...box(35, TABLE, 525, ROW * 5), ...rows, [297.5, TABLE, 297.5, TABLE + ROW * (kind === 'VPN' ? 4 : 1)],
        ...[115, 387.5].flatMap((x) => [...box(x, ICT, 160, 13), ...box(x, ICT + 16, 160, 13), ...box(x, ICT + 32, 160, 26)]),
    ];
}
type Map2 = (x: number, y: number) => [number, number];
const turned = (degrees: number): Map2 => (x, y) => {
    const a = (degrees * Math.PI) / 180;
    const [dx, dy] = [x - A4.width / 2, y - A4.height / 2];
    return [A4.width / 2 + dx * Math.cos(a) - dy * Math.sin(a), A4.height / 2 + dx * Math.sin(a) + dy * Math.cos(a)];
};
const sideways: Map2 = (x, y) => [A4.height - y, x];

function draw(lines: Line[], place: Map2 = (x, y) => [x, y], size = A4, cropTop = 0): PageImage {
    const [width, height] = [Math.round(size.width * PX), Math.round((size.height - cropTop) * PX)];
    const data = new Uint8ClampedArray(width * height * 4).fill(245);
    for (const [x1, y1, x2, y2] of lines) {
        const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * PX * 2);
        for (let i = 0; i <= steps; i++) {
            const [px, py] = place(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
            for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                const [x, y] = [Math.floor(px * PX) + ox, Math.floor((py - cropTop) * PX) + oy];
                if (x >= 0 && y >= 0 && x < width && y < height) data.fill(20, (y * width + x) * 4, (y * width + x) * 4 + 3);
            }
        }
    }
    return { data, width, height };
}

const EXPECTED: Record<keyof FormCells, [number, number, number, number]> = {
    number: [415, 32, 145, 12],
    server: [297.5, TABLE + ROW, 262.5, ROW], username: [297.5, TABLE + ROW * 2, 262.5, ROW], password: [297.5, TABLE + ROW * 3, 262.5, ROW],
    grantedOn: [115, ICT, 160, 13], grantedBy: [115, ICT + 16, 160, 13], signature: [115, ICT + 32, 160, 26],
};

/** Largest distance, in points, between where a corner was found and where it was drawn. */
function worstError(cells: FormCells, image: PageImage, place: Map2 = (x, y) => [x, y], cropTop = 0): number {
    return Math.max(...(Object.keys(cells) as Array<keyof FormCells>).flatMap((name) => {
        const [x, y, w, h] = EXPECTED[name];
        return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([cx, cy], i) => {
            const [ex, ey] = place(cx, cy);
            const { quad } = cells[name]!;
            return Math.hypot((quad[i * 2] * image.width) / PX - ex, (quad[i * 2 + 1] * image.height) / PX + cropTop - ey);
        });
    }));
}
/** The text still lands in its own row up to about 2 points off. */
const CLOSE = 1.2;

describe('findFormCells', () => {
    it.each([['straight', 0], ['tilted 3 degrees', 3], ['tilted -5 degrees', -5], ['upside down', 180]])('VPN form, %s: every cell where it was printed', (_name, degrees) => {
        const place = turned(degrees);
        const image = draw(formLines('VPN'), place);
        const cells = findFormCells(image, true)!;
        expect(Object.keys(cells).sort()).toEqual(Object.keys(EXPECTED).sort());
        expect(worstError(cells, image, place)).toBeLessThan(CLOSE);
        expect(cells.server.paper).toBe('#f5f5f5');
    });

    it('a landscape page holds the form on its side', () => {
        const image = draw(formLines('VPN'), sideways, { width: A4.height, height: A4.width });
        expect(worstError(findFormCells(image, true)!, image, sideways)).toBeLessThan(CLOSE);
    });

    it('the other forms have no access rows: found as such, and never taken for a VPN form', () => {
        const image = draw(formLines('OTHER'), turned(1));
        expect(worstError(findFormCells(image, false)!, image, turned(1))).toBeLessThan(CLOSE);
        expect(findFormCells(image, true)).toBeNull();
        // Papers of the other kinds printed before the rows were dropped still have them.
        expect(findFormCells(draw(formLines('VPN')), false)).not.toBeNull();
    });

    it('a cut-off header costs only the number; a cut-off table, no ICT boxes, or another page is not a form', () => {
        const image = draw(formLines('VPN'), undefined, A4, 60);
        const cells = findFormCells(image, true)!;
        expect(cells.number).toBeUndefined();
        expect(worstError(cells, image, undefined, 60)).toBeLessThan(CLOSE);
        expect(findFormCells(draw(formLines('VPN'), undefined, A4, TABLE + 5), true)).toBeNull();
        expect(findFormCells(draw(formLines('VPN').filter(([, y]) => y < ICT)), true)).toBeNull();
        expect(findFormCells(draw([]), true)).toBeNull();
    });
});

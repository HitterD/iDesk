import { A4, flat, paperForm, positionOf, tilted } from './signed-form.fixture';
import { paperColor, readPosition, type SignedFormPosition } from './signed-form-position';

describe('readPosition', () => {
    let cells: Awaited<ReturnType<typeof paperForm>>['cells'];
    beforeAll(async () => { ({ cells } = await paperForm()); });
    const read = (position: SignedFormPosition) => {
        const result = readPosition(position, A4);
        return typeof result === 'string' ? result : 'OK';
    };
    const moved = (name: string, dx: number, dy: number) => ({ ...cells, [name]: [cells[name][0] + dx, cells[name][1] + dy, cells[name][2], cells[name][3]] as [number, number, number, number] });

    it('accepts the form as printed, tilted, upside down, smaller, and without its header', () => {
        expect(read(positionOf(cells))).toBe('OK');
        expect(read(positionOf(cells, tilted(5)))).toBe('OK');
        expect(read(positionOf(cells, tilted(180)))).toBe('OK');
        expect(read(positionOf(cells, (x, y) => flat(x * 0.8 + 20, y * 0.8 + 40)))).toBe('OK');
        const { number: _number, ...rest } = cells;
        expect(read(positionOf(rest))).toBe('OK');
    });

    it('refuses more than 6 degrees and more than 10% perspective', () => {
        // Slightly smaller, so that the header stays on the page when it turns.
        const turned = (deg: number) => (x: number, y: number) => tilted(deg)(30 + x * 0.9, 42 + y * 0.9);
        expect(read(positionOf(cells, turned(5.9)))).toBe('OK');
        expect(read(positionOf(cells, turned(6.5)))).toBe('TILT');
        // The top of the sheet is further away: everything there is smaller.
        const photo = (k: number) => (x: number, y: number) => {
            const s = 1 - k * (1 - y / A4.height);
            return flat(A4.width / 2 + (x - A4.width / 2) * s, y);
        };
        expect(read(positionOf(cells, photo(0.05)))).toBe('OK');
        expect(read(positionOf(cells, photo(0.2)))).toBe('PERSPECTIVE');
    });

    it('refuses cells that are not where the form has them: the text would land on the wrong row', () => {
        expect(read(positionOf({ ...cells, server: cells.username, username: cells.password, password: cells.server }))).toBe('POSITION_INVALID');
        expect(read(positionOf(moved('password', 0, 14)))).toBe('POSITION_INVALID');
        expect(read(positionOf(moved('grantedBy', 0, 16)))).toBe('POSITION_INVALID');
        expect(read(positionOf(moved('number', 0, 24)))).toBe('POSITION_INVALID');
        expect(read(positionOf(moved('number', -60, 0)))).toBe('POSITION_INVALID');
        // ICT's right-hand boxes ("Akses Dihapus Pada") look the same but are not for this.
        const right = Object.fromEntries(['grantedOn', 'grantedBy', 'signature'].map((n) => [n, [387.5, ...cells[n].slice(1)]]));
        expect(read(positionOf({ ...cells, ...right } as never))).toBe('POSITION_INVALID');
    });

    it('refuses a wrong size, a mirrored cell, corners off the page and paper that is too dark', () => {
        const good = positionOf(cells);
        const withServer = (server: SignedFormPosition['server']) => read({ ...good, server });
        const [x1, y1, x2, y2, x3, y3, x4, y4] = good.server.quad;
        expect(withServer({ quad: [x2, y2, x1, y1, x4, y4, x3, y3] })).toBe('POSITION_INVALID');
        expect(withServer({ quad: [x1, y1, x2, y2, x3, y3 + 0.1, x4, y4 + 0.1] })).toBe('POSITION_INVALID');
        expect(withServer({ quad: [x1, y1, 1.2, y2, 1.2, y3, x4, y4] })).toBe('POSITION_INVALID');
        expect(withServer({ quad: [x1, y1, x1, y1, x1, y1, x1, y1] })).toBe('POSITION_INVALID');
        expect(withServer({ quad: good.server.quad, paper: '#101010' })).toBe('POSITION_INVALID');
        expect(paperColor('#ffffff')).toEqual([1, 1, 1]);
        expect(paperColor(undefined)).toEqual([1, 1, 1]);
    });
});

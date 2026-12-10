/*
 * Snow simulation for `SnowLayer` (mockup v5 `xmas.js`): pre-rendered sprites, three depth layers
 * (far small dots, middle dots, near soft bokeh) plus a few slowly turning six-armed crystals, and a
 * gentle changing wind. Pure canvas, no React: the component only owns the lifecycle.
 */
import { seeded } from './christmasAssets';

/** Frame budget: ~30 fps. */
export const FRAME_MS = 33;
/** Particle cap and density (one flake per this many px² of screen). */
export const MAX_FLAKES = 120;
export const STILL_FLAKES = 60;
const PX_PER_FLAKE = 9000;
const MAX_CRYSTALS = 9;
const EDGE = 8;

const WHITE = '255,255,255';
const BLUE_GREY = '92,128,188';

interface Flake { li: number; x: number; y: number; s: number; v: number; p: number; a: number; crystal: boolean; rot: number }
type SpriteSet = Record<'dotWhite' | 'dotBlue' | 'crystalWhite' | 'crystalBlue', HTMLCanvasElement>;

/** [min size, max size, min speed, max speed, share of flakes, base alpha] per depth layer. */
const LAYERS: readonly (readonly [number, number, number, number, number, number])[] = [
    [0.5, 1.2, 0.18, 0.32, 0.5, 0.4], [0.9, 2.0, 0.3, 0.55, 0.36, 0.6], [2.2, 3.8, 0.55, 0.9, 0.14, 0.4],
];

function sprite(rgb: string, kind: 'dot' | 'crystal', px: number, dpr: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    const z = Math.ceil(px * 2 * dpr);
    c.width = c.height = z;
    const x = c.getContext('2d');
    if (!x) return c;
    const m = z / 2;
    if (kind === 'dot') {
        const gr = x.createRadialGradient(m, m, 0, m, m, m);
        gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.45, `rgba(${rgb},.8)`); gr.addColorStop(1, `rgba(${rgb},0)`);
        x.fillStyle = gr;
        x.fillRect(0, 0, z, z);
        return c;
    }
    x.strokeStyle = `rgba(${rgb},.95)`; x.lineWidth = Math.max(1, z / 20); x.lineCap = 'round'; x.translate(m, m);
    for (let i = 0; i < 6; i++) {
        x.rotate(Math.PI / 3);
        x.beginPath();
        x.moveTo(0, 0); x.lineTo(0, -m * 0.9);
        x.moveTo(0, -m * 0.48); x.lineTo(m * 0.24, -m * 0.7);
        x.moveTo(0, -m * 0.48); x.lineTo(-m * 0.24, -m * 0.7);
        x.stroke();
    }
    return c;
}

/** How many flakes a w×h screen gets: proportional to area, capped. */
export function flakeCount(w: number, h: number, still: boolean): number {
    return Math.min(still ? STILL_FLAKES : MAX_FLAKES, Math.round((w * h) / PX_PER_FLAKE));
}

function spawn(w: number, h: number, still: boolean): Flake[] {
    const r = seeded(42), total = flakeCount(w, h, still), out: Flake[] = [];
    LAYERS.forEach(([s0, s1, v0, v1, share, a0], li) => {
        for (let i = 0; i < Math.round(total * share); i++) {
            out.push({ li, x: r() * w, y: r() * h, s: s0 + r() * (s1 - s0), v: v0 + r() * (v1 - v0), p: r() * 6.28, a: a0 + r() * 0.45, crystal: false, rot: 0 });
        }
    });
    for (let i = 0; i < Math.min(MAX_CRYSTALS, Math.round(total / 12)); i++) {
        out.push({ li: 2, x: r() * w, y: r() * h, s: 4.5 + r() * 3, v: 0.38 + r() * 0.3, p: r() * 6.28, a: 0.7 + r() * 0.25, crystal: true, rot: r() * 6.28 });
    }
    return out;
}

export interface SnowFieldOptions {
    /** Flakes above this y are drawn white (on the dark topbar); below, blue-grey on light content. */
    chromeHeight: number;
    /** Dark theme: everything white. Read every frame so a theme switch needs no restart. */
    isDark: () => boolean;
}

/** A sized snow field bound to one canvas: `draw()` paints, `step()` advances one ~33 ms frame. */
export function createSnowField(canvas: HTMLCanvasElement, w: number, h: number, still: boolean, opts: SnowFieldOptions) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d');
    const sprites: SpriteSet = {
        dotWhite: sprite(WHITE, 'dot', 6, dpr), dotBlue: sprite(BLUE_GREY, 'dot', 6, dpr),
        crystalWhite: sprite(WHITE, 'crystal', 9, dpr), crystalBlue: sprite(BLUE_GREY, 'crystal', 9, dpr),
    };
    const flakes = spawn(w, h, still);
    const r = seeded(7);
    let n = 0;

    const draw = () => {
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const dark = opts.isDark();
        for (const k of flakes) {
            const white = dark || k.y < opts.chromeHeight;
            const img = k.crystal ? (white ? sprites.crystalWhite : sprites.crystalBlue) : (white ? sprites.dotWhite : sprites.dotBlue);
            const z = k.s * (k.crystal ? 2 : 3.2);
            g.globalAlpha = Math.min(1, white ? k.a : k.a * (k.li === 2 ? 0.65 : 1));
            if (k.crystal) {
                g.save(); g.translate(k.x, k.y); g.rotate(k.rot); g.drawImage(img, -z / 2, -z / 2, z, z); g.restore();
            } else g.drawImage(img, k.x - z / 2, k.y - z / 2, z, z);
        }
        g.globalAlpha = 1;
    };

    const step = () => {
        n++;
        const wind = Math.sin(n / 240) * 0.3 + Math.sin(n / 71) * 0.08;
        for (const k of flakes) {
            k.y += k.v;
            k.p += 0.01 + k.li * 0.004;
            k.x += Math.sin(k.p) * (0.15 + k.li * 0.12) + wind * (0.35 + k.li * 0.35);
            if (k.crystal) k.rot += 0.005;
            if (k.y > h + EDGE) { k.y = -EDGE; k.x = r() * w; }
            if (k.x > w + EDGE) k.x = -EDGE;
            else if (k.x < -EDGE) k.x = w + EDGE;
        }
    };

    return { draw, step, size: flakes.length };
}

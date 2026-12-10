/*
 * Procedural Christmas art (approved mockup v5, `xmas-art.js` / `xmas-deco.js`): snow cap tiles, frost
 * flowers, the login snow drift, cap taper masks and the chat doodle. Deterministic (seeded), generated
 * once per page load and exposed to `christmas.css` as custom properties on `html.theme-xmas`.
 */
import { TABLER_XMAS } from './tablerXmasIcons';

type Mode = 'light' | 'dark';

/** Park–Miller LCG: same picture on every load. */
export const seeded = (seed: number) => () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
};
const f = (n: number) => n.toFixed(1);
const uri = (svg: string) => `url('data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}')`;

/** Dendrite: a stem with repeating side branches (ice flowers on glass), three stroke weights by depth. */
function crystal(r: () => number, x: number, y: number, ang: number, len: number, depth: number, out: string[][]): void {
    const x2 = x + Math.cos(ang) * len;
    const y2 = y + Math.sin(ang) * len;
    out[Math.min(depth, 2)].push(`M${f(x)} ${f(y)}L${f(x2)} ${f(y2)}`);
    if (!depth) return;
    const n = 3 + Math.floor(r() * 3);
    for (let i = 1; i <= n; i++) {
        const t = i / (n + 1);
        const bx = x + (x2 - x) * t;
        const by = y + (y2 - y) * t;
        const l = len * (0.22 + r() * 0.3) * (1 - t * 0.4);
        if (r() < 0.9) crystal(r, bx, by, ang + 1.0 + (r() - 0.5) * 0.3, l, depth - 1, out);
        if (r() < 0.9) crystal(r, bx, by, ang - 1.0 + (r() - 0.5) * 0.3, l, depth - 1, out);
    }
}

interface FrostOptions { w: number; h: number; corner: 'tr' | 'bl'; color: string; seed: number; dense?: number; opacity?: number; fadeLeft?: number }

/**
 * Frost in one corner: frozen haze (noise) + crystals + powder + star glints, fading through a 4-stop
 * elliptical gradient (no visible box edge). `fadeLeft` hides the left part so text never meets frost.
 */
function frost({ w, h, corner, color, seed, dense = 1, opacity = 1, fadeLeft = 0 }: FrostOptions): string {
    const r = seeded(seed);
    const out: string[][] = [[], [], []];
    const tr = corner === 'tr';
    const cx = tr ? w : 0, cy = tr ? 0 : h, sx = tr ? -1 : 1, sy = tr ? 1 : -1;
    const base = tr ? Math.PI * 0.75 : -Math.PI * 0.25;
    for (let i = 0; i < Math.round(16 * dense); i++) {
        const d = r() ** 1.4;
        crystal(r, cx + sx * d * w * 0.55, cy + sy * r() * h * 0.6, base + (r() - 0.5) * 2.4, (12 + r() * 34) * (1 - d * 0.5), 3, out);
    }
    let dots = '';
    for (let i = 0; i < 160 * dense; i++) {
        const d = r() ** 1.8;
        dots += `<circle cx="${f(cx + sx * d * w)}" cy="${f(cy + sy * (r() ** 1.3) * h)}" r="${f(0.3 + r() * 0.55)}"/>`;
    }
    let glints = '';
    for (let i = 0; i < 6; i++) {
        const x = cx + sx * (r() ** 1.5) * w * 0.5, y = cy + sy * r() * h * 0.5, l = 1.6 + r() * 2.2;
        glints += `<path d="M${f(x - l)} ${f(y)}H${f(x + l)}M${f(x)} ${f(y - l)}V${f(y + l)}"/>`;
    }
    const edge = fadeLeft
        ? `<linearGradient id="e" x1="0" x2="1"><stop offset="${f(fadeLeft)}" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient><mask id="k"><rect width="${w}" height="${h}" fill="url(#e)"/></mask>`
        : '';
    return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>`
        + `<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${w}" gradientTransform="translate(${cx} ${cy}) scale(1 ${f(h / w)}) translate(${-cx} ${-cy})"><stop offset="0" stop-color="#fff"/><stop offset=".3" stop-color="#fff" stop-opacity=".78"/><stop offset=".62" stop-color="#fff" stop-opacity=".28"/><stop offset=".88" stop-color="#fff" stop-opacity="0"/></radialGradient>`
        + `<mask id="m"><rect width="${w}" height="${h}" fill="url(#g)"/></mask>${edge}`
        + `<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1.6 -.75"/></filter></defs>`
        + `<g opacity="${opacity}"${fadeLeft ? ' mask="url(#k)"' : ''}><g mask="url(#m)"><rect width="${w}" height="${h}" fill="${color}" opacity=".07"/><rect width="${w}" height="${h}" filter="url(#n)" opacity=".38"/>`
        + `<g stroke="${color}" fill="none" stroke-linecap="round"><path d="${out[2].join('')}" stroke-width=".9" opacity=".95"/><path d="${out[1].join('')}" stroke-width=".6" opacity=".8"/><path d="${out[0].join('')}" stroke-width=".4" opacity=".65"/></g>`
        + `<g fill="${color}" opacity=".85">${dots}</g><g stroke="#fff" stroke-width=".6" stroke-linecap="round" opacity=".9">${glints}</g></g></g></svg>`);
}

/** Snow cap tile 240×24: thick lumps, blue-shadowed underside, hanging drips, glitter. Element edge sits at y≈13. */
function capTile(seed: number): string {
    const r = seeded(seed), W = 240;
    const pts: [number, number][] = [];
    for (let x = 0; x < W; x += 10 + Math.round(r() * 8)) pts.push([x, 3 + r() * 5]);
    pts.push([W, pts[0][1]]);
    let top = `M0 ${f(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        top += `Q${f((x0 + x1) / 2)} ${f(Math.min(y0, y1) - 2.5 - r() * 2)} ${x1} ${f(y1)}`;
    }
    let bot = '', x = W;
    const drips: [number, number][] = [];
    while (x > 0) {
        const nx = Math.max(0, x - 14 - r() * 16), y = 13 + r() * 2.2;
        if (r() < 0.35 && x - nx > 16 && nx > 4) {
            const m = (x + nx) / 2, dl = 4 + r() * 5;
            drips.push([m, y + dl]);
            bot += `L${f(m + 4)} ${f(y)}Q${f(m + 2.4)} ${f(y + dl - 1)} ${f(m)} ${f(y + dl)}Q${f(m - 2.4)} ${f(y + dl - 1)} ${f(m - 4)} ${f(y)}L${f(nx)} 13.5`;
        } else bot += `Q${f((x + nx) / 2)} ${f(y + 1.2)} ${f(nx)} 13.5`;
        x = nx;
    }
    let sp = '';
    for (let i = 0; i < 26; i++) sp += `<circle cx="${f(r() * W)}" cy="${f(5 + r() * 6)}" r="${f(0.35 + r() * 0.5)}"/>`;
    const drops = drips.map(([dx, dy]) => `<ellipse cx="${f(dx - 0.6)}" cy="${f(dy - 2.2)}" rx=".7" ry="1.1" fill="#fff" opacity=".9"/>`).join('');
    return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="24" viewBox="0 0 ${W} 24"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#f7faff"/><stop offset=".8" stop-color="#dde8f6"/><stop offset="1" stop-color="#c3d4ea"/></linearGradient></defs>`
        + `<path d="${top}L${W} 13.5${bot}Z" fill="url(#s)"/><path d="${top}" fill="none" stroke="#fff" stroke-width="1.2" opacity=".9" transform="translate(0 .7)"/>${drops}<g fill="#bcd6fb" opacity=".9">${sp}</g></svg>`);
}

/** Soft snow hills along the bottom of the login screen. */
function drift(): string {
    const r = seeded(77);
    let d = 'M0 46';
    for (let x = 0; x < 1440; x += 120) d += `Q${x + 60} ${f(16 + r() * 22)} ${x + 120} ${f(40 + r() * 14)}`;
    return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="90" viewBox="0 0 1440 90" preserveAspectRatio="none"><defs><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".96"/><stop offset="1" stop-color="#dfe9f6" stop-opacity=".92"/></linearGradient></defs><path d="${d}V90H0Z" fill="url(#d)"/><path d="${d}" fill="none" stroke="#fff" stroke-width="2.5" opacity=".9"/></svg>`);
}

/** Cap end mask: snow thins and curves down into the rounded corner instead of ending square. */
const taper = (right: boolean) => uri(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24" preserveAspectRatio="none"><path d="${right ? 'M48 24V13.2C36 13 26 9 18 4.5C12 1.5 6 0 0 0V24Z' : 'M0 24V13.2C12 13 22 9 30 4.5C36 1.5 42 0 48 0V24Z'}" fill="#000"/></svg>`);

/** [icon, x, y, rotation, scale]: thin-line Christmas doodle laid out like the original office doodle. */
const DOODLE: readonly [string, number, number, number, number][] = [
    ['christmas-tree', 16, 18, -8, 1.6], ['gift', 130, 14, 10, 1.4], ['snowman', 232, 30, 6, 1.5], ['candy', 74, 64, -20, 1.3],
    ['christmas-ball', 186, 82, 14, 1.4], ['sock', 18, 112, 12, 1.4], ['bell-ringing', 110, 110, -10, 1.4], ['deer', 250, 128, 0, 1.6],
    ['star', 60, 160, 0, 1.1], ['mug', 168, 170, 8, 1.4], ['sleigh', 14, 216, -6, 1.7], ['cookie', 112, 214, 16, 1.3],
    ['candle', 214, 226, -6, 1.4], ['bow', 268, 206, 12, 1.2], ['ice-skating', 66, 262, -12, 1.3], ['sparkles', 162, 262, 0, 1.2],
    ['snowflake', 256, 82, 0, 1.1], ['home-heart', 210, 296, 6, 1.3], ['lollipop', 14, 300, -14, 1.2],
];

/** Same ink and opacity as the office doodle (chat-doodle-*.svg) so bubbles keep their contrast. */
function doodle(mode: Mode): string {
    const ink = mode === 'dark' ? '#e2e8f0' : '#0f172a', op = mode === 'dark' ? '.06' : '.07';
    const icons = DOODLE.map(([n, x, y, rot, k]) => `<g transform="translate(${x} ${y}) rotate(${rot} ${12 * k} ${12 * k}) scale(${k})" stroke-width="${f(1.5 / k)}">${TABLER_XMAS[n] ?? ''}</g>`).join('');
    const flakes = [[200, 50], [92, 182], [290, 160], [180, 330], [300, 30]].map(([x, y]) => `<path d="M${x - 4} ${y}h8M${x} ${y - 4}v8M${x - 3} ${y - 3}l6 6M${x + 3} ${y - 3}l-6 6"/>`).join('');
    const dots = [[100, 40], [44, 92], [150, 140], [228, 186], [36, 186], [120, 300], [290, 260]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.8"/>`).join('');
    return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="340" viewBox="0 0 320 340" fill="none" stroke="${ink}" stroke-opacity="${op}" stroke-linecap="round" stroke-linejoin="round">${icons}<g stroke-width="1.5">${flakes}</g><g fill="${ink}" fill-opacity="${op}" stroke="none">${dots}</g></svg>`);
}

/** Frost opacity per surface, light / dark (mockup v5: search thinnest, stat cards softest in dark). */
const FROST_OPACITY = {
    card: [0.7, 0.42], composer: [0.95, 0.42], field: [0.95, 0.42], stat: [0.8, 0.3], search: [0.55, 0.4],
} as const;

/** Light frost is blue-grey ink on white surfaces; dark frost is white. */
function modeVars(mode: Mode): string {
    const c = mode === 'dark' ? '#ffffff' : '#6f96c9';
    const o = (k: keyof typeof FROST_OPACITY) => FROST_OPACITY[k][mode === 'dark' ? 1 : 0];
    const corner = (opacity: number) => frost({ w: 220, h: 120, corner: 'tr', color: c, seed: 5, opacity });
    const small = (opacity: number, fadeLeft = 0) => frost({ w: 160, h: 64, corner: 'tr', color: c, seed: 13, dense: 0.8, opacity, fadeLeft });
    return [
        `--xm-frost-card:${corner(o('card'))}`,
        `--xm-frost-card-bl:${frost({ w: 150, h: 100, corner: 'bl', color: c, seed: 9, dense: 0.7, opacity: o('card') })}`,
        `--xm-frost-composer:${corner(o('composer'))}`,
        `--xm-frost-field:${small(o('field'))}`,
        `--xm-frost-stat:${small(o('stat'))}`,
        // Search: only the right-most 64 of 96px carry frost, so the placeholder never meets it.
        `--xm-frost-search:${small(o('search'), 1 / 3)}`,
        `--xm-doodle:${doodle(mode)}`,
    ].join(';');
}

let cssText: string | null = null;

/** Stylesheet text defining every Christmas asset as a custom property (light and dark). Memoised. */
export function christmasAssetCss(): string {
    cssText ??= `html.theme-xmas{--xm-cap:${capTile(11)};--xm-cap2:${capTile(29)};--xm-drift:${drift()};--xm-tl:${taper(false)};--xm-tr:${taper(true)};${modeVars('light')}}`
        + `html.theme-xmas.dark{${modeVars('dark')}}`;
    return cssText;
}

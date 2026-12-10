/*
 * Static SVG markup for the hanging ornaments, the pine sprig and Santa's sleigh (approved mockup v5,
 * `xmas-art.js`, `xmas-deco.js`, `santa.js`). Generated from constants only (no user data), so it is safe
 * to inject. Every call takes an id prefix so gradient ids never collide between instances.
 */
import { seeded } from './christmasAssets';

const f = (n: number) => n.toFixed(1);

/* ---------- hanging ornaments: thin gold thread + striped glass ball / gold star / ice crystal ---------- */
type Kind = 'red' | 'gold' | 'frost' | 'green' | 'star' | 'flake';
/** [x, thread length, kind, radius, stripe?] */
export type HangItem = readonly [number, number, Kind, number, (0 | 1)?];

const PAL: Record<'red' | 'gold' | 'frost' | 'green', readonly [string, string, string]> = {
    red: ['#e0605a', '#a3201c', '#6e1210'], gold: ['#f6dc8a', '#d1a13a', '#8a6516'],
    frost: ['#ffffff', '#cfe0f5', '#8fb1d9'], green: ['#6fc79a', '#1f7a4d', '#0f4a2d'],
};

function ball(x: number, y: number, r: number, c: readonly string[], id: string, band?: 0 | 1): string {
    const cap = `<rect x="${f(x - r * 0.32)}" y="${f(y - r - r * 0.34)}" width="${f(r * 0.64)}" height="${f(r * 0.42)}" rx="${f(r * 0.1)}" fill="#d8b766"/><path d="M${f(x - r * 0.32)} ${f(y - r - r * 0.12)}h${f(r * 0.64)}" stroke="#9c7a2c" stroke-width=".6"/>`;
    const grad = `<radialGradient id="${id}" cx=".34" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".18" stop-color="${c[0]}"/><stop offset=".7" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></radialGradient>`;
    const stripe = band
        ? `<path d="M${f(x - r * 0.97)} ${f(y + r * 0.1)}Q${f(x)} ${f(y + r * 0.45)} ${f(x + r * 0.97)} ${f(y + r * 0.1)}" stroke="#fff" stroke-opacity=".55" stroke-width="${f(r * 0.13)}" fill="none"/><path d="M${f(x - r * 0.9)} ${f(y - r * 0.3)}Q${f(x)} ${f(y + r * 0.02)} ${f(x + r * 0.9)} ${f(y - r * 0.3)}" stroke="#fff" stroke-opacity=".35" stroke-width="${f(r * 0.06)}" fill="none" stroke-dasharray="${f(r * 0.12)} ${f(r * 0.18)}"/>`
        : '';
    const sx = x - r * 0.38, sy = y - r * 0.42;
    const shine = `<ellipse cx="${f(sx)}" cy="${f(sy)}" rx="${f(r * 0.2)}" ry="${f(r * 0.32)}" transform="rotate(35 ${f(sx)} ${f(sy)})" fill="#fff" opacity=".75"/>`;
    return `${grad}${cap}<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="url(#${id})"/>${stripe}${shine}`;
}

function star(x: number, y: number, r: number, id: string): string {
    let d = '';
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
        d += `${i ? 'L' : 'M'}${f(x + Math.cos(a) * rr)} ${f(y + Math.sin(a) * rr)}`;
    }
    return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#e7b84a"/><stop offset="1" stop-color="#9a6d14"/></linearGradient><path d="${d}Z" fill="url(#${id})" stroke="#8a6516" stroke-width=".5" stroke-linejoin="round"/>`;
}

/** Six-armed ice crystal with two pairs of side branches per arm. */
function flake(x: number, y: number, r: number): string {
    let d = '';
    for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3, cx = Math.cos(a), sy = Math.sin(a);
        d += `M${f(x)} ${f(y)}L${f(x + cx * r)} ${f(y + sy * r)}`;
        for (const t of [0.45, 0.72]) {
            const bx = x + cx * r * t, by = y + sy * r * t, l = r * (0.32 - t * 0.18);
            for (const s of [1, -1]) { const b = a + s * 0.85; d += `M${f(bx)} ${f(by)}l${f(Math.cos(b) * l)} ${f(Math.sin(b) * l)}`; }
        }
    }
    return `<path d="${d}" stroke="#eef5fe" stroke-width="${f(r * 0.14)}" stroke-linecap="round" fill="none"/><path d="${d}" stroke="#7fa3d1" stroke-width="${f(r * 0.045)}" stroke-linecap="round" fill="none" opacity=".85"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.15)}" fill="#fff"/>`;
}

/** Ornaments hanging from the top edge; each `.xm-sway` group swings gently (still under reduced motion). */
export function hangSvg(id: string, w: number, h: number, items: readonly HangItem[]): string {
    const body = items.map(([x, len, kind, r, band], i) => {
        const y = len + r, gid = `${id}${i}`, flat = kind === 'star' || kind === 'flake';
        const top = flat ? y - r : y - r - r * 0.34;
        const orn = kind === 'star' ? star(x, y, r, gid) : kind === 'flake' ? flake(x, y, r) : ball(x, y, r, PAL[kind], gid, band);
        const knot = flat ? `<circle cx="${x}" cy="${f(top)}" r="1.1" fill="#c9a44e"/>` : '';
        return `<g class="xm-sway" style="transform-origin:${x}px 0px;--d:${f((i * 0.71) % 3)}s;--a:${f(1.2 + (i % 3) * 0.5)}deg"><path d="M${x} 0V${f(top)}" stroke="#c9a44e" stroke-width=".8" opacity=".9"/>${knot}${orn}</g>`;
    }).join('');
    return `<svg class="xm-hang" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Ornament sets from mockup v5: ICT topbar, requester topbar, login corners. */
export const HANG_SETS = {
    agent: { w: 220, h: 56, items: [[14, 8, 'frost', 6, 1], [40, 20, 'gold', 7.5, 0], [66, 6, 'flake', 7], [92, 26, 'red', 9, 1], [120, 12, 'star', 7.5], [146, 30, 'green', 7, 1], [172, 6, 'gold', 6, 0], [198, 18, 'flake', 6.5]] },
    client: { w: 110, h: 56, items: [[12, 10, 'red', 7, 1], [40, 26, 'star', 7], [68, 6, 'frost', 6.5, 1], [96, 20, 'gold', 7.5, 0]] },
    loginLeft: { w: 260, h: 190, items: [[22, 40, 'red', 15, 1], [66, 96, 'gold', 12, 0], [104, 18, 'flake', 13], [146, 132, 'star', 13], [190, 56, 'frost', 11, 1], [232, 24, 'green', 9, 1]] },
    loginRight: { w: 260, h: 190, items: [[28, 22, 'gold', 9, 0], [70, 70, 'flake', 12], [112, 30, 'red', 11, 1], [156, 118, 'frost', 14, 1], [200, 46, 'star', 12], [238, 88, 'red', 13, 1]] },
} as const satisfies Record<string, { w: number; h: number; items: readonly HangItem[] }>;

/* ---------- pine sprig: layered snowy branches + two glossy baubles + holly berries ---------- */
interface Needles { stem: string[]; n1: string[]; n2: string[]; snow: string[] }

function branch(r: () => number, x: number, y: number, ang: number, len: number, out: Needles): void {
    const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
    out.stem.push(`M${f(x)} ${f(y)}Q${f((x + ex) / 2)} ${f((y + ey) / 2 - 2)} ${f(ex)} ${f(ey)}`);
    for (let t = 0.05; t < 1; t += 0.035) {
        const bx = x + (ex - x) * t, by = y + (ey - y) * t, nl = (7.5 - t * 4.5) * (0.8 + r() * 0.4) * (len / 50 + 0.4);
        for (const s of [1, -1]) {
            const a = ang + s * (0.75 + r() * 0.25);
            out[r() < 0.5 ? 'n1' : 'n2'].push(`M${f(bx)} ${f(by)}l${f(Math.cos(a) * nl)} ${f(Math.sin(a) * nl)}`);
        }
        if (t < 0.9 && r() < 0.3) out.snow.push(`<ellipse cx="${f(bx)}" cy="${f(by - 2.4)}" rx="${f(1.8 + r() * 1.8)}" ry="${f(1 + r() * 0.5)}"/>`);
    }
}

function bauble(x: number, y: number, rad: number, c1: string, c2: string, id: string): string {
    return `<radialGradient id="${id}" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".25" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient><line x1="${f(x)}" y1="${f(y - rad - 6)}" x2="${f(x)}" y2="${f(y - rad)}" stroke="#c9b48a" stroke-width=".6"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(rad)}" fill="url(#${id})"/><rect x="${f(x - 1.5)}" y="${f(y - rad - 1.6)}" width="3" height="2" rx=".5" fill="#d9b25a"/>`;
}

/** Sprig of 3–4 snowy branches; `big` is the login card corner version. */
export function sprigSvg(id: string, big = false): string {
    const r = seeded(big ? 8 : 3), k = big ? 1.7 : 0.9;
    const out: Needles = { stem: [], n1: [], n2: [], snow: [] };
    branch(r, 3, 15 * k, -0.12, 54 * k, out);
    branch(r, 9 * k, 16 * k, 0.3, 36 * k, out);
    branch(r, 22 * k, 13 * k, -0.6, 22 * k, out);
    if (big) branch(r, 18 * k, 16 * k, 0.08, 46 * k, out);
    const g = (a: string[], c: string, w: number) => `<path d="${a.join('')}" stroke="${c}" stroke-width="${f(w)}" fill="none" stroke-linecap="round"/>`;
    const holly = `<circle cx="${f(15 * k)}" cy="${f(22 * k)}" r="${f(2 * k)}" fill="#c62828"/><circle cx="${f(18.6 * k)}" cy="${f(23.4 * k)}" r="${f(1.8 * k)}" fill="#a91b1b"/><circle cx="${f(16.4 * k)}" cy="${f(25.6 * k)}" r="${f(1.6 * k)}" fill="#d43a3a"/><circle cx="${f(14.3 * k)}" cy="${f(21.3 * k)}" r="${f(0.6 * k)}" fill="#fff" opacity=".7"/>`;
    return `<svg class="xm-sprig-svg" viewBox="0 0 ${f(70 * k)} ${f(40 * k)}" aria-hidden="true" focusable="false">${g(out.stem, '#5c3f27', 1.2 * k)}${g(out.n2, '#1d6340', 1.1 * k)}${g(out.n1, '#3b9a63', 0.85 * k)}<g fill="#fff" opacity=".95">${out.snow.join('')}</g>${bauble(31 * k, 27 * k, 4.8 * k, '#e65c5c', '#8b1a1a', `${id}a`)}${bauble(46 * k, 22 * k, 3.7 * k, '#f5d277', '#a5720f', `${id}b`)}${holly}</svg>`;
}

/* ---------- Santa's sleigh pulled by two reindeer (front one with a red nose) ---------- */
const deer = (x: number, front: boolean) => `<g transform="translate(${x} 0)">`
    + '<path d="M4 17c2-4 8-6 15-5c3 .4 5 0 7-2l2 1c-1 3-3 5-6 6l1 7h-2l-1.6-5.5c-3 .7-6 .6-9 .1L8 25H6l1.2-6.6C5.5 18.6 4.6 18 4 17z" fill="#8a5a36"/>'
    + '<path d="M9 18l-3.5 6.5M18 18.6l2.5 6.4M23 17l4 5.5M11 18.6l1 6.4" stroke="#6e4426" stroke-width="1.6" stroke-linecap="round"/>'
    + '<path d="M26 10c1-1.4 2.6-2.2 4.4-2l1.4 1.6-1 1.6c-1.4.4-3 .2-4.2-.6z" fill="#8a5a36"/>'
    + '<path d="M28.4 8c-.6-2.4-.2-4.4 1-6M29 4.6l-2-1.4M30.6 8c1-2 2.6-3.2 4.4-3.6M33 4.6l.8-2" stroke="#5c3a22" stroke-width="1" stroke-linecap="round" fill="none"/>'
    + `<circle cx="29.4" cy="9.4" r=".6" fill="#1c1c1c"/>${front ? '<circle cx="32.2" cy="10.4" r="1.25" fill="#e23b3b"/><circle cx="32.2" cy="10.4" r="2.4" fill="#ff6b6b" opacity=".25"/>' : '<circle cx="32" cy="10.4" r=".8" fill="#3a2414"/>'}`
    + '<path d="M5 16.4c-1.2-.2-2-.8-2.4-1.8" stroke="#f3e9dc" stroke-width="1.6" stroke-linecap="round"/>'
    + '<path d="M12 13.6c4 1.2 8 1 12-.6" stroke="#b6262a" stroke-width="1.6" fill="none"/><circle cx="18" cy="14.4" r="1.1" fill="#e8c35a"/></g>';

const SLEIGH = '<g>'
    + '<path d="M14 26h-9c-2.6 0-3.6-2.6-2-4.4" stroke="#c9a44e" stroke-width="1.5" fill="none" stroke-linecap="round"/>'
    + '<path d="M6 13h26c2 0 3 1.4 2.8 3.2L33.6 22c-.3 1.6-1.6 2.6-3.2 2.6H10c-2.6 0-4.4-2-4.4-4.6z" fill="#b3202a"/>'
    + '<path d="M6 13h26" stroke="#e6c164" stroke-width="1.4"/><path d="M8 19.6h24" stroke="#e6c164" stroke-width=".8" opacity=".8"/>'
    + '<path d="M30 13c2-4 5-5 8-4" stroke="#b3202a" stroke-width="2.4" fill="none" stroke-linecap="round"/>'
    + '<path d="M12 24.6v2M28 24.6v2" stroke="#c9a44e" stroke-width="1.2"/>'
    + '<rect x="8" y="5" width="9" height="9" rx="2" fill="#6b4a2e"/><path d="M9 7.4c2.4.8 4.8.8 7.2 0" stroke="#8b6a44" stroke-width="1"/>'
    + '<rect x="10.6" y="1.6" width="5" height="5" rx="1" fill="#2f8a56"/><path d="M13.1 1.6v5M10.6 4.1h5" stroke="#e6c164" stroke-width=".8"/>'
    + '<path d="M20 13.4c0-3.4 1.6-5.6 4.4-5.6s4.4 2.2 4.4 5.6z" fill="#c4232c"/>'
    + '<circle cx="25" cy="5.4" r="2.6" fill="#f2c9a5"/>'
    + '<path d="M22.6 6c.4 2.8 1.6 4 2.8 4s2.2-1.2 2.4-3.6c-.8.6-1.8.8-2.6.8s-1.8-.4-2.6-1.2z" fill="#fff"/>'
    + '<path d="M22.4 4.4c.4-2.6 2-3.8 4-3.4 1.4.3 2.2 1.4 2.4 3l-1 .4c-.4-.8-1-1.4-1.8-1.6-1.6-.4-2.6.4-3.4 1.8z" fill="#c4232c"/><path d="M22 4.6h5.4" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/><circle cx="28.8" cy="4.6" r="1" fill="#fff"/>'
    + '<path d="M27.6 10.4l5-2.4" stroke="#c4232c" stroke-width="1.8" stroke-linecap="round"/></g>';

/** Sleigh + two reindeer + gold reins, 118×30, facing right (deer in front). */
export const SANTA_SVG = '<svg class="xm-santa-svg" viewBox="0 0 118 30" aria-hidden="true" focusable="false">'
    + '<path d="M37 15.6C46 13 54 14.6 62 14.2M64 14.6c8-.6 14-.6 20-1.6" stroke="#e6c164" stroke-width=".8" fill="none"/>'
    + `<g class="xm-gallop">${SLEIGH}</g><g class="xm-gallop is-b">${deer(46, false)}</g><g class="xm-gallop">${deer(80, true)}</g></svg>`;

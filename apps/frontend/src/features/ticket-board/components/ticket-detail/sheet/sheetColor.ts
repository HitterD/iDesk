/**
 * Colour helpers for spreadsheet cell formats. Every colour that leaves this module is a
 * strict `#RRGGBB` string, so it can be put in a React style object without any CSS injection risk.
 */
export const HEX_COLOR = /^#[0-9A-F]{6}$/;

/** Dark theme cell background (`--idesk-surface` in tokens.css `.dark`: hsl(240 5% 13%)). */
export const DARK_SURFACE = '#1F1F23';
/** WCAG AA for normal text. */
const MIN_CONTRAST = 4.5;
const LIGHTEN_STEP = 0.04;
const DARK_TEXT = '#000000';
const LIGHT_TEXT = '#FFFFFF';
const NAMED_COLORS: Record<string, string> = {
    black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF',
    yellow: '#FFFF00', gray: '#808080', grey: '#808080', silver: '#C0C0C0', maroon: '#800000',
    navy: '#000080', purple: '#800080', orange: '#FFA500', teal: '#008080', olive: '#808000',
};

export const isHexColor = (value: unknown): value is string => typeof value === 'string' && HEX_COLOR.test(value);

/** `#rgb`, `#rrggbb`, `rgb(r, g, b)` or a basic colour name → `#RRGGBB`; anything else (windowtext, var(), url()) → null. */
export function normalizeColor(raw: string | null | undefined): string | null {
    const value = (raw ?? '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(value)) return value.toUpperCase();
    if (/^#[0-9a-f]{3}$/.test(value)) return `#${value.slice(1).split('').map(ch => ch + ch).join('')}`.toUpperCase();
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(1|1\.0+|0?\.\d+|0))?\s*\)$/.exec(value);
    if (rgb) {
        if (rgb[4] !== undefined && Number(rgb[4]) < 1) return null;
        const parts = rgb.slice(1, 4).map(Number);
        return parts.every(part => part <= 255) ? toHex(parts) : null;
    }
    return NAMED_COLORS[value] ?? null;
}

const toHex = (rgb: number[]): string => `#${rgb.map(part => Math.round(part).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const toRgb = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex: string): number {
    const [r, g, b] = toRgb(hex).map(part => {
        const c = part / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `background` (text of a filled cell without its own colour). */
export const readableTextOn = (background: string): string =>
    contrastRatio(DARK_TEXT, background) >= contrastRatio(LIGHT_TEXT, background) ? DARK_TEXT : LIGHT_TEXT;

/**
 * Dark mode only: a text colour that is too dark for a dark cell background is mixed toward
 * white until it reaches AA contrast. Light backgrounds (filled cells) keep the original colour.
 */
export function brightenForDark(color: string, background: string): string {
    if (contrastRatio(color, background) >= MIN_CONTRAST || luminance(background) > 0.18) return color;
    const rgb = toRgb(color);
    for (let mix = LIGHTEN_STEP; mix < 1; mix += LIGHTEN_STEP) {
        const next = toHex(rgb.map(part => part + (255 - part) * mix));
        if (contrastRatio(next, background) >= MIN_CONTRAST) return next;
    }
    return LIGHT_TEXT;
}

import { normalizeColor } from './sheetColor';
import { cleanCellFormat } from './sheetFormat';
import type { SheetAlign, SheetCellFormat } from './sheetTable';

/**
 * Reads the cell format Excel / Google Sheets put on a copied `<td>`: inline `style`, plus the
 * `.xlNN { … }` class rules Excel writes in its `<style>` block. Only a fixed set of properties
 * is read and every value is normalised (hex colour, enum, weight), so nothing from the source
 * CSS is ever stored or rendered as-is.
 */
export type ClassStyles = Map<string, Record<string, string>>;

const RULE = /([^{}]+)\{([^{}]*)\}/g;
const CLASS_SELECTOR = /^(?:td|th)?\.([\w-]{1,40})$/i;
const MAX_RULES = 2_000;
const BOLD_WEIGHT = /^(bold|bolder|[6-9]00)$/;
const ALIGNS: readonly SheetAlign[] = ['left', 'center', 'right'];
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
/** Excel writes `.5pt` (thin), `1.0pt` (medium) and `1.5pt`/`2.0pt` (thick); browsers use px. */
const MEDIUM_PX = 1.25;
const THICK_PX = 2;
const PT_TO_PX = 4 / 3;

/** Class → declarations from every `<style>` of the clipboard document (simple class selectors only). */
export function readClassStyles(doc: ParentNode): ClassStyles {
    const styles: ClassStyles = new Map();
    const css = Array.from(doc.querySelectorAll('style')).map(style => style.textContent ?? '').join('\n')
        .replace(/<!--|-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    let count = 0;
    for (const match of css.matchAll(RULE)) {
        if (++count > MAX_RULES) break;
        const declarations = parseDeclarations(match[2]);
        for (const selector of match[1].split(',')) {
            const name = CLASS_SELECTOR.exec(selector.trim())?.[1];
            if (name) styles.set(name, { ...(styles.get(name) ?? {}), ...declarations });
        }
    }
    return styles;
}

export function parseDeclarations(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const part of text.split(';')) {
        const colon = part.indexOf(':');
        if (colon <= 0) continue;
        out[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim().replace(/\s*!important$/i, '');
    }
    return out;
}

/** Declarations that apply to a cell: class rules first, inline style wins (including shorthand overrides). */
export function cellDeclarations(element: Element, classes: ClassStyles): Record<string, string> {
    const fromClasses = (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
        .reduce<Record<string, string>>((acc, name) => ({ ...acc, ...(classes.get(name) ?? {}) }), {});
    const inline = parseDeclarations(element.getAttribute('style') ?? '');
    if ('background' in inline && !('background-color' in inline)) delete fromClasses['background-color'];
    if ('background-color' in inline && !('background' in inline)) delete fromClasses.background;
    if ('border' in inline) {
        for (const side of SIDES) clearBorderSide(fromClasses, side);
    } else if (fromClasses.border && SIDES.some(side => hasInlineSideBorder(inline, side))) {
        // Expand class `border` shorthand before per-side inline overrides so untouched sides keep the class border.
        for (const side of SIDES) fromClasses[`border-${side}`] ??= fromClasses.border;
        delete fromClasses.border;
    }
    for (const side of SIDES) {
        if (`border-${side}` in inline) { delete fromClasses[`border-${side}-width`]; delete fromClasses[`border-${side}-style`]; }
    }
    return { ...fromClasses, ...inline };
}

const hasInlineSideBorder = (inline: Record<string, string>, side: typeof SIDES[number]): boolean =>
    `border-${side}` in inline || `border-${side}-width` in inline || `border-${side}-style` in inline;

function clearBorderSide(declarations: Record<string, string>, side: typeof SIDES[number]): void {
    delete declarations[`border-${side}`];
    delete declarations[`border-${side}-width`];
    delete declarations[`border-${side}-style`];
}

export function formatFromDeclarations(css: Record<string, string>, element: Element): SheetCellFormat {
    const fill = normalizeColor(css['background-color'] ?? firstToken(css.background));
    const color = normalizeColor(css.color);
    const cssAlign = (css['text-align'] ?? '').toLowerCase() as SheetAlign;
    const attrAlign = (element.getAttribute('align') ?? '').toLowerCase() as SheetAlign;
    const align = ALIGNS.includes(cssAlign) ? cssAlign : ALIGNS.includes(attrAlign) ? attrAlign : undefined;
    return cleanCellFormat({
        bold: BOLD_WEIGHT.test((css['font-weight'] ?? '').toLowerCase()) || undefined,
        italic: /^(italic|oblique)$/i.test(css['font-style'] ?? '') || undefined,
        fill: fill ?? undefined,
        color: color ?? undefined,
        align,
        border: readBorders(css),
    });
}

/** `background: #FFC7CE` or `background: rgb(…) none` → the colour part only. */
function firstToken(value: string | undefined): string | undefined {
    if (!value) return undefined;
    return /^rgba?\([^)]*\)/i.exec(value.trim())?.[0] ?? value.trim().split(/\s+/)[0];
}

function readBorders(css: Record<string, string>): string | undefined {
    const tokens = SIDES.flatMap(side => {
        const weight = borderWeightOf(css[`border-${side}`] ?? css.border, css[`border-${side}-width`], css[`border-${side}-style`]);
        return weight ? [`${side}-${weight}`] : [];
    });
    return tokens.length ? tokens.join(' ') : undefined;
}

function borderWeightOf(shorthand: string | undefined, width: string | undefined, style: string | undefined): 'medium' | 'thick' | null {
    if (style && /\bnone\b|\bhidden\b/i.test(style)) return null;
    if (width && /\bnone\b|\bhidden\b/i.test(width)) return null;
    const value = `${width ?? ''} ${shorthand ?? ''}`.toLowerCase();
    if (!value.trim() || (/\bnone\b|\bhidden\b/.test(value) && !width)) return null;
    const isDouble = /\bdouble\b/.test(value);
    const size = /(\d*\.?\d+)(pt|px)/.exec(value);
    const px = size ? Number(size[1]) * (size[2] === 'pt' ? PT_TO_PX : 1) : /\bthick\b/.test(value) ? THICK_PX + 1 : /\bmedium\b/.test(value) ? MEDIUM_PX + 0.5 : 0;
    if (isDouble || px > THICK_PX) return 'thick';
    if (px >= MEDIUM_PX) return 'medium';
    return null;
}

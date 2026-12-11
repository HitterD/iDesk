import type { CSSProperties } from 'react';
import { brightenForDark, DARK_SURFACE, isHexColor, readableTextOn } from './sheetColor';
import { borderWeight } from './sheetFormat';
import type { SheetCellFormat } from './sheetTable';

/** Screen widths of Excel's medium / thick lines. */
const BORDER_PX = { medium: 2, thick: 3 } as const;
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const CAPITAL: Record<typeof SIDES[number], 'Top' | 'Right' | 'Bottom' | 'Left'> = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' };

/**
 * Text colours a cell shows: `light` is the stored colour (or black/white picked for a fill
 * without its own colour), `dark` the same colour lifted to AA contrast on the dark theme.
 * Returns null when the cell keeps the theme text colour.
 */
export function cellTextColors(cell: SheetCellFormat): { light: string; dark: string } | null {
    const fill = isHexColor(cell.fill) ? cell.fill : null;
    const own = isHexColor(cell.color) ? cell.color : null;
    if (!own && !fill) return null;
    const light = own ?? readableTextOn(fill!);
    return { light, dark: brightenForDark(light, fill ?? DARK_SURFACE) };
}

/**
 * React style object for a formatted cell. Only validated values are used (hex colours, enums,
 * fixed widths). The dark-mode text colour travels as `--sheet-fg-dark` and is applied by
 * sheet.css under `.dark`, so the stored colour stays the one written inline (and copied).
 */
export function sheetCellStyle(cell: SheetCellFormat): CSSProperties | undefined {
    const style: CSSProperties & Record<string, string> = {};
    if (isHexColor(cell.fill)) style.backgroundColor = cell.fill;
    const colors = cellTextColors(cell);
    if (colors) {
        style.color = colors.light;
        style['--sheet-fg-dark'] = colors.dark;
    }
    if (cell.bold) style.fontWeight = 700;
    if (cell.italic) style.fontStyle = 'italic';
    if (cell.align) style.textAlign = cell.align;
    for (const side of SIDES) {
        const weight = borderWeight(cell.border, side);
        if (weight) style[`border${CAPITAL[side]}`] = `${BORDER_PX[weight]}px solid currentColor`;
    }
    return Object.keys(style).length ? style : undefined;
}

/** CSS text for exporting a cell to Excel (copy): the stored values only, never theme colours. */
export function exportCellCss(cell: SheetCellFormat): string {
    const parts: string[] = [];
    if (isHexColor(cell.fill)) parts.push(`background:${cell.fill}`);
    if (isHexColor(cell.color)) parts.push(`color:${cell.color}`);
    if (cell.bold) parts.push('font-weight:700');
    if (cell.italic) parts.push('font-style:italic');
    if (cell.align) parts.push(`text-align:${cell.align}`);
    for (const side of SIDES) {
        const weight = borderWeight(cell.border, side);
        if (weight) parts.push(`border-${side}:${weight === 'thick' ? '2.0pt' : '1.0pt'} solid windowtext`);
    }
    return parts.join(';');
}

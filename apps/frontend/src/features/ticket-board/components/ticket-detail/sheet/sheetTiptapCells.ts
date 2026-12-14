import { TableCell, TableHeader } from '@tiptap/extension-table';
import { cellTextColors, sheetCellStyle } from './sheetCellStyle';
import { isHexColor, normalizeColor } from './sheetColor';
import { sanitizeBorder } from './sheetFormat';

/**
 * Note-document table cells with the Excel cell format: `fill`, `color` (#RRGGBB) and `border`
 * (validated tokens). Values are re-checked on parse and on render, and rendered through the same
 * style builder as chat sheets — never as a stored style string. The backend validator
 * (ticket-note-document.validation.ts) accepts exactly these attributes.
 */
const colorAttribute = (dataName: string, cssValue: (element: HTMLElement) => string) => ({
    default: null,
    parseHTML: (element: HTMLElement) => normalizeColor(element.getAttribute(dataName) ?? cssValue(element)),
    renderHTML: () => ({}),
});

const formatAttributes = {
    align: {
        default: null,
        parseHTML: (element: HTMLElement) => {
            const value = (element.getAttribute('data-align') || element.style.textAlign || element.getAttribute('align') || '').toLowerCase();
            return value === 'left' || value === 'center' || value === 'right' ? value : null;
        },
        renderHTML: () => ({}),
    },
    fill: colorAttribute('data-fill', element => element.style.backgroundColor),
    color: colorAttribute('data-color', element => element.style.color),
    border: {
        default: null,
        parseHTML: (element: HTMLElement) => sanitizeBorder(element.getAttribute('data-border') ?? undefined) ?? null,
        renderHTML: () => ({}),
    },
};

/** Inline style + data attributes for a cell, built only from validated values. */
export function renderCellFormat(attrs: Record<string, unknown>): Record<string, string> {
    const align = attrs.align === 'left' || attrs.align === 'center' || attrs.align === 'right' ? attrs.align : undefined;
    const fill = isHexColor(attrs.fill) ? attrs.fill : undefined;
    const color = isHexColor(attrs.color) ? attrs.color : undefined;
    const border = typeof attrs.border === 'string' ? sanitizeBorder(attrs.border) ?? undefined : undefined;
    const style = sheetCellStyle({ align, fill, color, border }) as Record<string, string | number> | undefined;
    if (!style) return {};
    const css = Object.entries(style).map(([key, value]) => `${key.startsWith('--') ? key : key.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`)}:${value}`).join(';');
    return {
        style: css,
        ...(align ? { 'data-align': align } : {}),
        ...(fill ? { 'data-fill': fill } : {}),
        ...(color ? { 'data-color': color } : {}),
        ...(border ? { 'data-border': border } : {}),
        ...(cellTextColors({ fill, color }) ? { class: 'has-fg' } : {}),
    };
}

function withFormat<T extends typeof TableCell | typeof TableHeader>(base: T): T {
    return base.extend({
        addAttributes() {
            const parent = this.parent?.() ?? {};
            return { ...parent, ...formatAttributes };
        },
        renderHTML({ node, HTMLAttributes }) {
            const rendered = this.parent?.({ node, HTMLAttributes }) as [string, Record<string, string>, number];
            const [tag, attrs, hole] = rendered;
            const format = renderCellFormat(node.attrs);
            if (!format.style) return rendered;
            const style = [attrs.style, format.style].filter(Boolean).join(';');
            return [tag, { ...attrs, ...format, style, class: [attrs.class, format.class].filter(Boolean).join(' ') || undefined }, hole];
        },
    }) as T;
}

export const SheetTableCell = withFormat(TableCell);
export const SheetTableHeader = withFormat(TableHeader);

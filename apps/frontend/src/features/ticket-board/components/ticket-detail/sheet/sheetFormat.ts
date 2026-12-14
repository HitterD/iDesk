import { isHexColor } from './sheetColor';
import { MAX_SHEET_CELLS, MAX_SHEET_COLUMNS, MAX_SHEET_SPAN, type SheetAlign, type SheetCell, type SheetCellFormat, type SheetTable } from './sheetTable';

/**
 * Cell formats of a pasted Excel table travel inside the message text as one line right under
 * the GFM table: `<!--idesk-sheet {json}-->`. Older readers still see a normal GFM table (the
 * comment is stripped by every server-side preview). The JSON holds only validated values:
 *   s: styles  [{ b, i, f, c, a, d }]   (b/i = 1, f/c = #RRGGBB, a = align enum, d = border tokens)
 *   r: rows    ["0*2,1,2*3", ...]       style index per cell (0 = none), run-length `index*count`
 *   m: merges  [[row, col, colspan, rowspan], ...]
 * The backend re-validates the same grammar (sheet-format.validator.ts) before storing.
 */
export const SHEET_FORMAT_PREFIX = '<!--idesk-sheet ';
const SHEET_FORMAT_SUFFIX = '-->';
export const SHEET_FORMAT_LINE = /^<!--idesk-sheet (\{[^<>]*\})-->$/;
const FORMAT_VERSION = 1;
/**
 * Styles one table may carry. The server validator has the same cap (`MAX_STYLES` in
 * apps/backend/src/shared/core/validators/sheet-format.validator.ts): a longer line is refused
 * there, so the encoder clamps to it as well and the caller warns the user about lost formats.
 */
export const MAX_SHEET_STYLES = 1_000;
const ALIGNS: readonly SheetAlign[] = ['left', 'center', 'right'];
const BORDER_SIDES = ['top', 'right', 'bottom', 'left'] as const;
const BORDER_WEIGHTS = ['medium', 'thick'] as const;
const BORDER_TOKEN = /^(top|right|bottom|left)-(medium|thick)$/;
const RUN_TOKEN = /^(\d{1,4})(?:\*(\d{1,2}))?$/;
const STYLE_KEYS = new Set(['b', 'i', 'f', 'c', 'a', 'd']);

interface StyleJson { b?: 1; i?: 1; f?: string; c?: string; a?: SheetAlign; d?: string }
interface FormatJson { v: number; s: StyleJson[]; r: string[]; m: number[][] }

/** Border tokens in canonical top/right/bottom/left order; unknown tokens make the value invalid. */
export function sanitizeBorder(value: unknown): string | undefined | null {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.length > 60) return null;
    const tokens = value.split(' ').filter(Boolean);
    if (!tokens.length || tokens.some(token => !BORDER_TOKEN.test(token))) return null;
    const bySide = new Map(tokens.map(token => token.split('-') as [string, string]));
    if (bySide.size !== tokens.length) return null;
    return BORDER_SIDES.filter(side => bySide.has(side)).map(side => `${side}-${bySide.get(side)}`).join(' ');
}

export const borderWeight = (border: string | undefined, side: typeof BORDER_SIDES[number]): typeof BORDER_WEIGHTS[number] | undefined =>
    BORDER_WEIGHTS.find(weight => border?.split(' ').includes(`${side}-${weight}`));

/** Keeps only valid format fields of a cell (drops anything unknown or malformed). */
export function cleanCellFormat(cell: SheetCellFormat): SheetCellFormat {
    const border = sanitizeBorder(cell.border);
    return {
        ...(cell.bold === true ? { bold: true } : {}),
        ...(cell.italic === true ? { italic: true } : {}),
        ...(isHexColor(cell.fill) ? { fill: cell.fill } : {}),
        ...(isHexColor(cell.color) ? { color: cell.color } : {}),
        ...(cell.align && ALIGNS.includes(cell.align) ? { align: cell.align } : {}),
        ...(border ? { border } : {}),
    };
}

function toStyleJson(format: SheetCellFormat): StyleJson | null {
    const style: StyleJson = {
        ...(format.bold ? { b: 1 as const } : {}), ...(format.italic ? { i: 1 as const } : {}),
        ...(format.fill ? { f: format.fill } : {}), ...(format.color ? { c: format.color } : {}),
        ...(format.align ? { a: format.align } : {}), ...(format.border ? { d: format.border } : {}),
    };
    return Object.keys(style).length ? style : null;
}

/** The format line for a table, or '' when nothing beyond plain text and bold needs to travel. */
export function encodeSheetFormat(table: SheetTable): string {
    const styles: string[] = [];
    const styleIndex = new Map<string, number>();
    const rows = table.rows.map(row => runLength(row.map(cell => {
        const style = toStyleJson(cleanCellFormat(cell));
        if (!style) return 0;
        const key = JSON.stringify(style);
        const found = styleIndex.get(key);
        if (found !== undefined) return found;
        // Past the cap the cell keeps its text (and merge) but loses its look: the server would
        // refuse the whole line, losing every format of the table instead of just the extra styles.
        if (styles.length >= MAX_SHEET_STYLES) return 0;
        styles.push(key);
        styleIndex.set(key, styles.length);
        return styles.length;
    })));
    const merges = table.rows.flatMap((row, r) => row.flatMap((cell, c) =>
        (cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1 ? [[r, c, cell.colspan ?? 1, cell.rowspan ?? 1]] : []));
    if (!styles.length && !merges.length) return '';
    const json = `{"v":${FORMAT_VERSION},"s":[${styles.join(',')}],"r":${JSON.stringify(rows)},"m":${JSON.stringify(merges)}}`;
    return `${SHEET_FORMAT_PREFIX}${json}${SHEET_FORMAT_SUFFIX}`;
}

/** Whether the table carries more distinct cell styles than one format line may hold (they are clamped). */
export function exceedsSheetStyleLimit(table: SheetTable): boolean {
    const keys = new Set<string>();
    for (const row of table.rows) {
        for (const cell of row) {
            const style = toStyleJson(cleanCellFormat(cell));
            if (!style) continue;
            keys.add(JSON.stringify(style));
            if (keys.size > MAX_SHEET_STYLES) return true;
        }
    }
    return false;
}

function runLength(indexes: number[]): string {
    if (indexes.every(index => index === 0)) return '';
    const parts: string[] = [];
    for (let i = 0; i < indexes.length;) {
        let end = i + 1;
        while (end < indexes.length && indexes[end] === indexes[i] && end - i < 99) end += 1;
        parts.push(end - i > 1 ? `${indexes[i]}*${end - i}` : `${indexes[i]}`);
        i = end;
    }
    return parts.join(',');
}

/**
 * Applies a format line to the table it follows. Returns null when the line is not a valid
 * format for exactly this grid; the caller then shows the table without formats.
 */
export function applySheetFormat(table: SheetTable, line: string): SheetTable | null {
    const parsed = parseFormatJson(line);
    const width = table.rows[0]?.length ?? 0;
    if (!parsed || parsed.r.length !== table.rows.length) return null;
    const styles = parsed.s.map(parseStyle);
    if (styles.some(style => !style)) return null;
    const indexRows = parsed.r.map(row => expandRuns(row, width, styles.length));
    if (indexRows.some(row => !row)) return null;
    const rows: SheetCell[][] = table.rows.map((row, r) => row.map((cell, c) => {
        const index = indexRows[r]![c];
        return index ? { ...cell, ...styles[index - 1]! } : cell;
    }));
    for (const merge of parsed.m) {
        const [r, c, colspan, rowspan] = merge;
        if (!validMerge(merge, table.rows.length, width)) return null;
        rows[r][c] = { ...rows[r][c], ...(colspan > 1 ? { colspan } : {}), ...(rowspan > 1 ? { rowspan } : {}) };
    }
    return { rows, styled: true };
}

function parseFormatJson(line: string): FormatJson | null {
    const match = SHEET_FORMAT_LINE.exec(line.trim());
    if (!match) return null;
    let value: unknown;
    try { value = JSON.parse(match[1]); } catch { return null; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const json = value as Partial<FormatJson>;
    if (Object.keys(json).some(key => !['v', 's', 'r', 'm'].includes(key)) || json.v !== FORMAT_VERSION) return null;
    if (!Array.isArray(json.s) || json.s.length > MAX_SHEET_STYLES) return null;
    if (!Array.isArray(json.r) || json.r.length > MAX_SHEET_CELLS || json.r.some(row => typeof row !== 'string')) return null;
    if (!Array.isArray(json.m) || json.m.length > MAX_SHEET_CELLS || json.m.some(m => !Array.isArray(m) || m.length !== 4)) return null;
    return json as FormatJson;
}

function parseStyle(value: unknown): SheetCellFormat | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const style = value as Record<string, unknown>;
    if (!Object.keys(style).length || Object.keys(style).some(key => !STYLE_KEYS.has(key))) return null;
    if ((style.b !== undefined && style.b !== 1) || (style.i !== undefined && style.i !== 1)) return null;
    if ((style.f !== undefined && !isHexColor(style.f)) || (style.c !== undefined && !isHexColor(style.c))) return null;
    if (style.a !== undefined && !ALIGNS.includes(style.a as SheetAlign)) return null;
    const border = sanitizeBorder(style.d);
    if (border === null) return null;
    return cleanCellFormat({ bold: style.b === 1, italic: style.i === 1, fill: style.f as string, color: style.c as string,
        align: style.a as SheetAlign, border });
}

function expandRuns(row: string, width: number, styleCount: number): number[] | null {
    if (row === '') return Array.from({ length: width }, () => 0);
    const out: number[] = [];
    for (const token of row.split(',')) {
        const match = RUN_TOKEN.exec(token);
        if (!match) return null;
        const index = Number(match[1]);
        const count = match[2] === undefined ? 1 : Number(match[2]);
        if (index > styleCount || count < 1 || out.length + count > width) return null;
        out.push(...Array.from({ length: count }, () => index));
    }
    return out.length === width ? out : null;
}

function validMerge(merge: number[], rows: number, width: number): boolean {
    const [r, c, colspan, rowspan] = merge;
    const ints = merge.every(n => Number.isSafeInteger(n));
    return ints && r >= 0 && c >= 0 && r < rows && c < width && colspan >= 1 && rowspan >= 1
        && colspan <= MAX_SHEET_SPAN && rowspan <= MAX_SHEET_SPAN && c + colspan <= width && r + rowspan <= rows
        && width <= MAX_SHEET_COLUMNS && (colspan > 1 || rowspan > 1);
}

/** Message text without format lines (previews, quotes, plain copy). */
export const stripSheetFormat = (content: string): string =>
    content.split('\n').filter(line => !SHEET_FORMAT_LINE.test(line.trim())).join('\n');

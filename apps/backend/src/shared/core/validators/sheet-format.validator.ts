import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * Excel cell formats travel inside chat / note / ticket text as one line under a GFM table:
 * `<!--idesk-sheet {"v":1,"s":[...],"r":[...],"m":[...]}-->` (frontend sheet/sheetFormat.ts).
 * The server never renders it, but it re-validates the grammar so only bounded, enum or
 * `#RRGGBB` values are ever stored: no free CSS, no markup, no oversized payloads.
 * Whether the line fits the table above it is checked by the reader, which then drops it.
 */
const PREFIX = '<!--idesk-sheet';
const FORMAT_LINE = /^<!--idesk-sheet (\{[^<>]*\})-->$/;
const HEX_COLOR = /^#[0-9A-F]{6}$/;
const ALIGNS = new Set(['left', 'center', 'right']);
const BORDER_TOKEN = /^(top|right|bottom|left)-(medium|thick)$/;
const RUN_TOKEN = /^(\d{1,4})(?:\*(\d{1,2}))?$/;
const STYLE_KEYS = new Set(['b', 'i', 'f', 'c', 'a', 'd']);
const TOP_KEYS = new Set(['v', 's', 'r', 'm']);
const FORMAT_VERSION = 1;
/** Shared cap with the frontend encoder (`MAX_SHEET_STYLES` in sheet/sheetFormat.ts), which clamps to it. */
export const MAX_SHEET_STYLES = 1_000;
/** Cells one pasted table may hold (frontend `MAX_SHEET_CELLS` in sheet/sheetTable.ts); rows and merges never exceed it. */
export const MAX_SHEET_CELLS = 10_000;
/**
 * Longest stored text that may carry a pasted table: chat reply, edited message, note discussion
 * message, ticket description and personal template (frontend `MAX_SHEET_MESSAGE_LENGTH`).
 * Sized for a medium sheet (~200 rows × 7 columns with many colours). Every column is `text`.
 */
export const SHEET_MESSAGE_MAX_LENGTH = 50_000;
const MAX_STYLES = MAX_SHEET_STYLES;
const MAX_ROWS = MAX_SHEET_CELLS;
const MAX_MERGES = MAX_SHEET_CELLS;
const MAX_SPAN = 50;
const MAX_COLUMNS = 50;
const MAX_INDEX = MAX_SHEET_CELLS;

export function isValidSheetFormatLine(line: string): boolean {
    const match = FORMAT_LINE.exec(line.trim());
    if (!match) return false;
    let value: unknown;
    try { value = JSON.parse(match[1]); } catch { return false; }
    if (!isPlainObject(value) || Object.keys(value).some(key => !TOP_KEYS.has(key)) || value.v !== FORMAT_VERSION) return false;
    const { s, r, m } = value as { s: unknown; r: unknown; m: unknown };
    if (!Array.isArray(s) || s.length > MAX_STYLES || !s.every(isValidStyle)) return false;
    if (!Array.isArray(r) || r.length > MAX_ROWS || !r.every(row => typeof row === 'string' && (row === '' || validRow(row, s.length)))) return false;
    return Array.isArray(m) && m.length <= MAX_MERGES && m.every(isValidMerge);
}

function validRow(row: string, styleCount: number): boolean {
    let width = 0;
    return row.split(',').every(token => {
        const match = RUN_TOKEN.exec(token);
        if (!match || Number(match[1]) > styleCount) return false;
        const count = Number(match[2] ?? 1);
        width += count;
        return count > 0 && width <= MAX_COLUMNS;
    });
}

function isValidStyle(value: unknown): boolean {
    if (!isPlainObject(value)) return false;
    const keys = Object.keys(value);
    if (!keys.length || keys.some(key => !STYLE_KEYS.has(key))) return false;
    const style = value as Record<string, unknown>;
    if (style.b !== undefined && style.b !== 1) return false;
    if (style.i !== undefined && style.i !== 1) return false;
    if (style.f !== undefined && !(typeof style.f === 'string' && HEX_COLOR.test(style.f))) return false;
    if (style.c !== undefined && !(typeof style.c === 'string' && HEX_COLOR.test(style.c))) return false;
    if (style.a !== undefined && !ALIGNS.has(style.a as string)) return false;
    return style.d === undefined || isValidBorder(style.d);
}

export function isValidBorder(value: unknown): boolean {
    if (typeof value !== 'string' || value.length > 60) return false;
    const tokens = value.split(' ');
    const sides = new Set(tokens.map(token => token.split('-')[0]));
    return tokens.length > 0 && tokens.every(token => BORDER_TOKEN.test(token)) && sides.size === tokens.length;
}

function isValidMerge(value: unknown): boolean {
    if (!Array.isArray(value) || value.length !== 4 || !value.every(n => Number.isSafeInteger(n))) return false;
    const [row, col, colspan, rowspan] = value as number[];
    return row >= 0 && col >= 0 && row < MAX_INDEX && col < MAX_INDEX
        && colspan >= 1 && rowspan >= 1 && colspan <= MAX_SPAN && rowspan <= MAX_SPAN && (colspan > 1 || rowspan > 1);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

/** One message for both the DTO decorator and the reply services that re-check the stored text. */
export const SHEET_FORMAT_INVALID_MESSAGE = 'Format tabel tidak valid.';

/** Every line that starts like a format line must be a valid one (a half-valid line is refused, not stored). */
export function hasOnlyValidSheetFormats(content: string): boolean {
    return content.split('\n').every(line => !line.trim().startsWith(PREFIX) || isValidSheetFormatLine(line));
}

/** Text without format lines, for previews, push bodies, quotes and search. */
export function stripSheetFormat(content: string): string {
    if (!content.includes(PREFIX)) return content;
    return content.split('\n').filter(line => !line.trim().startsWith(PREFIX)).join('\n');
}

export function IsSafeSheetFormat(validationOptions?: ValidationOptions) {
    return function (object: object, propertyName: string) {
        registerDecorator({
            name: 'isSafeSheetFormat',
            target: object.constructor,
            propertyName,
            options: { message: SHEET_FORMAT_INVALID_MESSAGE, ...validationOptions },
            validator: { validate: (value: unknown) => typeof value !== 'string' || hasOnlyValidSheetFormats(value) },
        });
    };
}

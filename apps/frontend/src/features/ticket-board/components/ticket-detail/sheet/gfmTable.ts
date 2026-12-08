import { normalizeSheet, type SheetCell, type SheetTable } from './sheetTable';

/** Line break inside a GFM cell (cells are single-line by spec). */
const CELL_BREAK = '<br>';
const CELL_BREAK_PATTERN = /<br\s*\/?>/gi;
const DIVIDER_CELL = /^\s*:?-{3,}:?\s*$/;
const BOLD_CELL = /^\*\*(.+)\*\*$/s;

export type MessageSegment = { kind: 'text'; text: string } | { kind: 'table'; table: SheetTable };

/** GFM table text: header row, `| --- |` divider, body rows. Pipes are escaped, cell breaks become `<br>`. */
export function sheetToGfm(table: SheetTable): string {
    const width = table.rows[0]?.length ?? 0;
    const line = (row: SheetCell[]) => `| ${Array.from({ length: width }, (_, i) => formatCell(row[i])).join(' | ')} |`;
    const [header, ...body] = table.rows;
    return [line(header.map(cell => ({ text: cell.text }))), `|${' --- |'.repeat(width)}`, ...body.map(line)].join('\n');
}

/** Intro text and table joined into one message body, separated by a blank line as GFM requires. */
export function composeTableMessage(text: string, table: SheetTable | null): string {
    const intro = text.trim();
    if (!table) return intro;
    return intro ? `${intro}\n\n${sheetToGfm(table)}` : sheetToGfm(table);
}

/**
 * Splits a message into plain-text and GFM-table segments. Anything that is not a well-formed
 * table (header + divider with the same column count) stays text, so older messages render as before.
 */
export function splitMessageTables(content: string): MessageSegment[] {
    const lines = content.split('\n');
    const segments: MessageSegment[] = [];
    let text: string[] = [];
    const flush = () => {
        const value = text.join('\n').replace(/^\n+|\n+$/g, '');
        if (value) segments.push({ kind: 'text', text: value });
        text = [];
    };
    for (let i = 0; i < lines.length; i += 1) {
        const header = isTableLine(lines[i]) ? splitRow(lines[i]) : null;
        const divider = header && isTableLine(lines[i + 1] ?? '') ? splitRow(lines[i + 1]) : null;
        if (!header || !divider || divider.length !== header.length || !divider.every(cell => DIVIDER_CELL.test(cell))) {
            text.push(lines[i]);
            continue;
        }
        let end = i + 2;
        while (end < lines.length && isTableLine(lines[end])) end += 1;
        const rows = [header, ...lines.slice(i + 2, end).map(splitRow)].map(row => row.map(parseCell));
        const table = normalizeSheet(rows.map(row => Array.from({ length: header.length }, (_, j) => row[j] ?? { text: '' })), { preserveWidth: true });
        flush();
        if (table) segments.push({ kind: 'table', table });
        i = end - 1;
    }
    flush();
    return segments;
}

export const hasMessageTable = (content: string | null | undefined): boolean =>
    Boolean(content?.includes('|')) && splitMessageTables(content ?? '').some(segment => segment.kind === 'table');

function formatCell(cell?: SheetCell): string {
    const text = (cell?.text ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, CELL_BREAK).trim();
    return cell?.bold && text ? `**${text}**` : text;
}

function parseCell(raw: string): SheetCell {
    const value = raw.trim();
    const bold = BOLD_CELL.exec(value);
    const text = (bold ? bold[1] : value).replace(CELL_BREAK_PATTERN, '\n').replace(/\\([\\|])/g, '$1');
    return bold ? { text, bold: true } : { text };
}

function isTableLine(line: string): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.length > 1;
}

/** Splits on unescaped pipes; the leading and trailing pipe are optional per GFM. */
function splitRow(line: string): string[] {
    const cells: string[] = [];
    let current = '';
    const trimmed = line.trim();
    for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] === '\\' && i + 1 < trimmed.length) { current += trimmed[i] + trimmed[i + 1]; i += 1; }
        else if (trimmed[i] === '|') { cells.push(current); current = ''; }
        else current += trimmed[i];
    }
    cells.push(current);
    if (trimmed.startsWith('|')) cells.shift();
    if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop();
    return cells;
}

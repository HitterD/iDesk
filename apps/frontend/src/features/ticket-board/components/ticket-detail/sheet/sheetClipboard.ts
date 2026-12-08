import { normalizeSheet, type SheetCell, type SheetTable } from './sheetTable';

const BOLD_STYLE = /font-weight\s*:\s*(bold|[6-9]00)/i;
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'TR']);
const MAX_COLSPAN = 50;
/** Excel pads empty cells with non-breaking spaces. */
const NBSP = new RegExp(String.fromCharCode(0xa0), 'g');

export interface ReadClipboardOptions { allowSingleRowTsv?: boolean }

/**
 * Reads a table copied from Excel / Google Sheets (or any HTML table). HTML `<table>` wins;
 * otherwise tab-separated text (multi-line by default, or single-row >= 2 cells when
 * `allowSingleRowTsv` is enabled for explicit table paste). Styles, fonts and colours are
 * dropped — only rows, columns, line breaks inside cells and bold survive. Returns null for
 * anything that is not at least a 2-cell table, so ordinary text paste keeps its default behaviour.
 */
export function readClipboardTable(data: Pick<DataTransfer, 'getData'>, options?: ReadClipboardOptions): SheetTable | null {
    const html = data.getData('text/html');
    const fromHtml = html && /<table[\s>]/i.test(html) ? parseHtmlTable(html) : null;
    if (fromHtml) return fromHtml;
    return parseTsv(data.getData('text/plain'), { allowSingleRow: options?.allowSingleRowTsv });
}

export function parseHtmlTable(html: string): SheetTable | null {
    // DOMParser builds an inert document: no scripts run and no resources load.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('table');
    if (!table) return null;
    const rows = Array.from(table.querySelectorAll('tr'))
        .filter(row => row.closest('table') === table)
        .map(row => Array.from(row.children).filter(cell => cell.tagName === 'TD' || cell.tagName === 'TH').flatMap(readCell));
    return atLeastTwoCells(normalizeSheet(rows));
}

function readCell(element: Element): SheetCell[] {
    const cell: SheetCell = { text: cellText(element).replace(NBSP, ' ').replace(/[ \t]+\n/g, '\n').trim() };
    if (isBold(element)) cell.bold = true;
    const span = Math.min(MAX_COLSPAN, Math.max(1, Number(element.getAttribute('colspan')) || 1));
    return [cell, ...Array.from({ length: span - 1 }, () => ({ text: '' }))];
}

function cellText(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/[\r\n]+/g, ' ');
    if (!(node instanceof Element)) return '';
    if (node.tagName === 'BR') return '\n';
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return '';
    const inner = Array.from(node.childNodes).map(cellText).join('');
    return BLOCK_TAGS.has(node.tagName) && node.nextSibling ? `${inner}\n` : inner;
}

function isBold(element: Element): boolean {
    if (BOLD_STYLE.test(element.getAttribute('style') ?? '')) return true;
    const text = element.textContent?.trim() ?? '';
    if (!text) return false;
    const strong = Array.from(element.querySelectorAll('b, strong, [style*="font-weight"]'))
        .filter(node => node.tagName !== 'SPAN' || BOLD_STYLE.test(node.getAttribute('style') ?? ''));
    return strong.some(node => node.textContent?.trim() === text);
}

/** Excel/Sheets TSV: tabs split cells, quoted cells may hold tabs, newlines and doubled quotes. */
export function parseTsv(text: string, options?: { allowSingleRow?: boolean }): SheetTable | null {
    if (!text || !text.includes('\t')) return null;
    const rows: SheetCell[][] = [[]];
    let cell = '';
    let quoted = false;
    const source = text.replace(/\r\n?/g, '\n');
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i];
        if (quoted) {
            if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
            else if (char === '"') quoted = false;
            else cell += char;
        } else if (char === '"' && cell === '') quoted = true;
        else if (char === '\t') { rows[rows.length - 1].push({ text: cell.trim() }); cell = ''; }
        else if (char === '\n') { rows[rows.length - 1].push({ text: cell.trim() }); rows.push([]); cell = ''; }
        else cell += char;
    }
    rows[rows.length - 1].push({ text: cell.trim() });
    while (rows.length && !rows[rows.length - 1].some(item => item.text.trim())) rows.pop();
    if (options?.allowSingleRow && rows.length === 1) {
        return rows[0].length >= 2 && rows[0].some(item => item.text.trim()) ? { rows: [rows[0]] } : null;
    }
    const table = normalizeSheet(rows);
    return table && table.rows.length >= 2 ? atLeastTwoCells(table) : null;
}

function atLeastTwoCells(table: SheetTable | null): SheetTable | null {
    if (!table) return null;
    return table.rows.length * (table.rows[0]?.length ?? 0) >= 2 ? table : null;
}

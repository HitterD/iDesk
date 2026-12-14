import { cellDeclarations, formatFromDeclarations, readClassStyles, type ClassStyles } from './sheetHtmlStyle';
import { dropHidden, hiddenColumnsFromCols, isHiddenCell, isHiddenRow } from './sheetHidden';
import { hasSheetFormat, MAX_SHEET_CELLS, MAX_SHEET_SPAN, normalizeSheet, type SheetCell, type SheetTable } from './sheetTable';

const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'TR']);
/** Excel pads empty cells with non-breaking spaces. */
const NBSP = new RegExp(String.fromCharCode(0xa0), 'g');
/** Visible rows read before giving up: the size check later rejects anything bigger anyway. */
const MAX_READ_ROWS = MAX_SHEET_CELLS + 1;

export interface ReadClipboardOptions { allowSingleRowTsv?: boolean }

/**
 * Reads a table copied from Excel / Google Sheets (or any HTML table). HTML `<table>` wins;
 * otherwise tab-separated text (multi-line by default, or single-row >= 2 cells when
 * `allowSingleRowTsv` is enabled for explicit table paste). From HTML the cell format is kept
 * as validated values (sheetHtmlStyle.ts); fonts, sizes and any other CSS are dropped.
 * Returns null for anything that is not at least a 2-cell table, so ordinary text paste keeps its default behaviour.
 */
export function readClipboardTable(data: Pick<DataTransfer, 'getData'>, options?: ReadClipboardOptions): SheetTable | null {
    // A clipboard holding only files (some browsers / synthetic events) has no string data to read.
    const read = (type: string) => (typeof data.getData === 'function' ? data.getData(type) : '') || '';
    const html = read('text/html');
    const fromHtml = html && /<table[\s>]/i.test(html) ? parseHtmlTable(html) : null;
    if (fromHtml) return fromHtml;
    return parseTsv(read('text/plain'), { allowSingleRow: options?.allowSingleRowTsv });
}

export function parseHtmlTable(html: string): SheetTable | null {
    // Template contents are inert and never inserted into the live page.
    const template = document.createElement('template');
    template.innerHTML = html;
    const bounds = findFragmentBounds(template.content);
    const table = findFragmentTable(template.content, bounds);
    if (!table) return null;
    const classes = readClassStyles(template.content);
    const rowElements = readRows(table, classes, bounds);
    const rows = rowElements.map(row => Array.from(row.children).filter(cell => cell.tagName === 'TD' || cell.tagName === 'TH'));
    const hiddenRows = new Set(rowElements.flatMap((row, r) => isHiddenRow(row, classes) ? [r] : []));
    const { grid: placed, hiddenCells } = placeCells(rows, classes);
    const cols = readCols(table, bounds);
    const hiddenColumns = new Set([...hiddenColumnsFromCols(cols, classes), ...hiddenCellColumns(placed, hiddenCells, hiddenRows)]);
    const grid = dropHidden(placed, hiddenRows, hiddenColumns);
    const styled = hasSheetFormat({ rows: grid });
    // Keep every cell the user selected in Excel/Sheets, including leading/trailing empty rows and columns.
    const normalized = normalizeSheet(grid, { preserveWidth: true, preserveHeight: true });
    if (!normalized) return null;
    return atLeastTwoCells(styled ? { ...normalized, styled } : normalized);
}

interface FragmentBounds { start: Comment; end: Comment }

/** Locates Excel / Windows CF_HTML `<!--StartFragment-->` ... `<!--EndFragment-->` markers when both exist. */
function findFragmentBounds(root: ParentNode): FragmentBounds | null {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    let start: Comment | null = null;
    let end: Comment | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node as Comment).data.trim().toLowerCase();
        if (text === 'startfragment' && !start) start = node as Comment;
        else if (text === 'endfragment' && start) { end = node as Comment; break; }
    }
    return start && end ? { start, end } : null;
}

const isNodeInFragment = (node: Node, bounds: FragmentBounds): boolean =>
    Boolean(bounds.start.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
    && Boolean(bounds.end.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING);

function findFragmentTable(root: ParentNode, bounds: FragmentBounds | null): Element | null {
    const tables = Array.from(root.querySelectorAll('table'));
    if (!bounds) return tables[0] ?? null;
    return tables.find(table => table.contains(bounds.start) || isNodeInFragment(table, bounds)) ?? tables[0] ?? null;
}

function readCols(table: Element, bounds: FragmentBounds | null): Element[] {
    const all = Array.from(table.querySelectorAll('col')).filter(node => node.closest('table') === table);
    if (!bounds) return all;
    const inBounds = all.filter(col => isNodeInFragment(col, bounds));
    return inBounds.length ? inBounds : all;
}

/** Rows of this table (not nested ones) within the fragment bounds, cut once MAX_READ_ROWS visible rows were read. */
function readRows(table: Element, classes: ClassStyles, bounds: FragmentBounds | null): Element[] {
    const rows = Array.from(table.querySelectorAll('tr'))
        .filter(row => row.closest('table') === table && (!bounds || isNodeInFragment(row, bounds)));
    let visible = 0;
    const end = rows.findIndex(row => !isHiddenRow(row, classes) && ++visible > MAX_READ_ROWS);
    return end < 0 ? rows : rows.slice(0, end);
}

/** A column counts as hidden when its visible-row cells are `display:none` (blank padding cells aside). */
function hiddenCellColumns(grid: SheetCell[][], hiddenCells: Set<string>, hiddenRows: Set<number>): number[] {
    if (!hiddenCells.size) return [];
    const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
    const rows = grid.map((_, r) => r).filter(r => !hiddenRows.has(r));
    return Array.from({ length: width }, (_, c) => c)
        .filter(c => rows.some(r => hiddenCells.has(`${r}:${c}`)) && rows.every(r => hiddenCells.has(`${r}:${c}`) || !grid[r][c]?.text));
}

/**
 * Puts `<td>`s on a grid the way a browser does: a cell starts at the first free column of its
 * row, and colspan / rowspan reserve the cells they cover (stored as empty cells under the anchor).
 * Excel marks long text overflowing into empty adjacent cells with `mso-ignore:colspan`: that
 * occupies the horizontal grid slots without creating a merged cell.
 */
function placeCells(rows: Element[][], classes: ClassStyles): { grid: SheetCell[][]; hiddenCells: Set<string> } {
    const grid: SheetCell[][] = [];
    const taken = new Set<string>();
    const hiddenCells = new Set<string>();
    rows.forEach((cells, r) => {
        grid[r] = grid[r] ?? [];
        let c = 0;
        for (const element of cells) {
            while (taken.has(`${r}:${c}`)) c += 1;
            if (c >= MAX_SHEET_CELLS) break;
            const css = cellDeclarations(element, classes);
            const rawColspan = spanOf(element, 'colspan');
            const ignoreColspan = /\bcolspan\b/i.test(css['mso-ignore'] ?? '');
            const colspan = ignoreColspan ? 1 : rawColspan;
            const rowspan = Math.min(spanOf(element, 'rowspan'), rows.length - r);
            if (isHiddenCell(element, classes)) hiddenCells.add(`${r}:${c}`);
            grid[r][c] = { ...readCell(element, css), ...(colspan > 1 ? { colspan } : {}), ...(rowspan > 1 ? { rowspan } : {}) };
            for (let dr = 0; dr < rowspan; dr += 1) {
                for (let dc = 0; dc < rawColspan; dc += 1) {
                    taken.add(`${r + dr}:${c + dc}`);
                    if (dr || dc) (grid[r + dr] = grid[r + dr] ?? [])[c + dc] = { text: '' };
                }
            }
            c += rawColspan;
        }
    });
    return { grid: grid.map(row => Array.from({ length: row.length }, (_, i) => row[i] ?? { text: '' })), hiddenCells };
}

const spanOf = (element: Element, name: string): number =>
    Math.min(MAX_SHEET_SPAN, Math.max(1, Math.floor(Number(element.getAttribute(name))) || 1));

function readCell(element: Element, css: Record<string, string>): SheetCell {
    const text = cellText(element).replace(NBSP, ' ').replace(/[ \t]+\n/g, '\n').trim();
    const format = formatFromDeclarations(css, element);
    const bold = format.bold || wrapsWholeCell(element, 'b, strong');
    const italic = format.italic || wrapsWholeCell(element, 'i, em');
    return { text, ...format, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}) };
}

function cellText(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
        let value = node.textContent ?? '';
        // Excel indents the line after `<br>` in HTML source; strip that source indentation, keep real `&nbsp;`.
        if (node.previousSibling instanceof Element && node.previousSibling.tagName === 'BR') {
            value = value.replace(/^[\r\n]+[ \t]*/, '');
        }
        return value.replace(/[\r\n]+[ \t]*/g, ' ');
    }
    if (!(node instanceof Element)) return '';
    if (node.tagName === 'BR') return '\n';
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return '';
    const inner = Array.from(node.childNodes).map(cellText).join('');
    return BLOCK_TAGS.has(node.tagName) && node.nextSibling ? `${inner}\n` : inner;
}

/** Inline formatting applies to the cell only if it surrounds all its text. */
function wrapsWholeCell(element: Element, selector: string): boolean {
    const text = element.textContent?.trim();
    return Boolean(text) && Array.from(element.querySelectorAll(selector)).some(node => node.textContent?.trim() === text);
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
    // Strip only trailing blank lines without tabs (line-ending artifacts), keeping selected empty TSV rows (`\t`).
    while (rows.length > 1 && rows[rows.length - 1].length === 1 && !rows[rows.length - 1][0].text) rows.pop();
    if (options?.allowSingleRow && rows.length === 1) {
        return rows[0].length >= 2 && rows[0].some(item => item.text.trim()) ? { rows: [rows[0]] } : null;
    }
    const table = normalizeSheet(rows, { preserveWidth: true, preserveHeight: true });
    return table && table.rows.length >= 2 ? atLeastTwoCells(table) : null;
}

function atLeastTwoCells(table: SheetTable | null): SheetTable | null {
    if (!table) return null;
    return table.rows.length * (table.rows[0]?.length ?? 0) >= 2 ? table : null;
}

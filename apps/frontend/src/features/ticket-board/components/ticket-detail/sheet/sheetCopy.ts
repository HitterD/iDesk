import { escapeHtml, htmlDocument, sheetToHtml, sheetToTsv } from './sheetExport';
import { coveredCells, type SheetTable } from './sheetTable';

/**
 * Copy out of rendered sheets (chat bubbles, note discussion, ticket description). The browser's
 * own copy would carry the theme (dark cell background, light text, row numbers) into Excel, so
 * while a selection touches a sheet this handler writes the clipboard itself:
 *   text/html  — the selected text plus each selected table rebuilt from its stored cell format
 *   text/plain — the same text, tables as TSV
 * Selections without a sheet keep the browser's default copy.
 */
const sheets = new Map<string, SheetTable>();
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3']);
/** Parts of a bubble that are chrome, not message content. */
const SKIP_SELECTOR = '[data-copy-skip], .chat-meta, .chat-tools';
let listening = false;

/** Remembers the data behind a rendered sheet; returns the cleanup for the effect. */
export function registerSheet(key: string, table: SheetTable): () => void {
    sheets.set(key, table);
    if (!listening && typeof document !== 'undefined') {
        document.addEventListener('copy', handleCopy);
        listening = true;
    }
    return () => { sheets.delete(key); };
}

export function handleCopy(event: ClipboardEvent): void {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !event.clipboardData) return;
    const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
    if (!ranges.some(touchesSheet)) return;
    const parts = serializeRanges(ranges);
    const html = parts.map(part => part.html).join('');
    const text = parts.map(part => part.text).join('\n').replace(/^\n+|\n+$/g, '');
    if (!html && !text) return;
    event.clipboardData.setData('text/html', htmlDocument(html));
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
}

function tableKeyOf(node: Node | null): string | null {
    const element = node instanceof Element ? node : node?.parentElement;
    return element?.closest('table[data-sheet-key]')?.getAttribute('data-sheet-key') ?? null;
}

/** Merges adjacent multi-range cell selections belonging to the same sheet while keeping each range's own table context. */
function serializeRanges(ranges: Range[]): Serialized[] {
    const parts: Serialized[] = [];
    for (let i = 0; i < ranges.length;) {
        const key = tableKeyOf(ranges[i].commonAncestorContainer);
        const table = key ? sheets.get(key) : undefined;
        if (table) {
            const picked = new Set<string>();
            let j = i;
            while (j < ranges.length && tableKeyOf(ranges[j].commonAncestorContainer) === key) {
                collectPicked(ranges[j].cloneContents(), picked);
                j += 1;
            }
            if (picked.size) {
                parts.push(exportPickedSet(table, picked));
            } else {
                while (i < j) { parts.push(serialize(ranges[i].cloneContents(), ranges[i])); i += 1; }
            }
            i = j;
        } else {
            parts.push(serialize(ranges[i].cloneContents(), ranges[i]));
            i += 1;
        }
    }
    return parts;
}

function touchesSheet(range: Range): boolean {
    const root = range.commonAncestorContainer;
    const element = root instanceof Element ? root : root.parentElement;
    if (element?.closest('table[data-sheet-key]')) return true;
    return Array.from(element?.querySelectorAll('table[data-sheet-key]') ?? []).some(table => range.intersectsNode(table));
}

interface Serialized { html: string; text: string }

/** A range clone: table fragments are rebuilt from their stored data, everything else is plain text. */
export function serialize(fragment: DocumentFragment, sourceRange?: Range): Serialized {
    const table = sheetOf(fragment, sourceRange);
    if (table) return exportPicked(table, fragment);
    const out: Serialized = { html: '', text: '' };
    fragment.childNodes.forEach(node => append(out, walk(node)));
    return out;
}

function walk(node: Node): Serialized {
    if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        return { html: escapeHtml(text).replace(/\n/g, '<br>'), text };
    }
    if (!(node instanceof Element) || node.matches(SKIP_SELECTOR)) return { html: '', text: '' };
    if (node.tagName === 'BR') return { html: '<br>', text: '\n' };
    if (node.matches('table[data-sheet-key]')) {
        const table = sheets.get(node.getAttribute('data-sheet-key') ?? '');
        if (table) {
            const picked = exportPicked(table, node);
            return picked.html || picked.text ? { html: picked.html, text: `\n${picked.text}\n` } : { html: '', text: '' };
        }
    }
    const inner: Serialized = { html: '', text: '' };
    node.childNodes.forEach(child => append(inner, walk(child)));
    return BLOCK_TAGS.has(node.tagName) ? { html: `<p>${inner.html}</p>`, text: `${inner.text}\n` } : inner;
}

function append(target: Serialized, part: Serialized): void {
    target.html += part.html;
    target.text += part.text;
}

/** A selection that starts and ends inside one table clones only rows/cells, not the table element. */
function sheetOf(fragment: DocumentFragment, sourceRange?: Range): SheetTable | null {
    if (fragment.querySelector('table')) return null;
    const cell = fragment.querySelector('[data-r][data-c]');
    if (!cell) return null;
    const range = sourceRange ?? (document.getSelection()?.rangeCount ? document.getSelection()!.getRangeAt(0) : null);
    const key = range ? tableKeyOf(range.commonAncestorContainer) : null;
    return key ? sheets.get(key) ?? null : null;
}

function collectPicked(root: ParentNode, target: Set<string>): void {
    root.querySelectorAll('[data-r][data-c]').forEach(cell => {
        target.add(`${cell.getAttribute('data-r')}:${cell.getAttribute('data-c')}`);
    });
}

function exportPicked(table: SheetTable, root: ParentNode): Serialized {
    const picked = new Set<string>();
    collectPicked(root, picked);
    if (picked.size === 0) return { html: '', text: '' };
    return exportPickedSet(table, picked);
}

function exportPickedSet(table: SheetTable, picked: Set<string>): Serialized {
    // Every visible cell selected = the whole table, merges and the cells they cover included.
    const visible = table.rows.reduce((sum, row) => sum + row.length, 0) - coveredCells(table).size;
    const pick = picked.size >= visible ? undefined : picked;
    return { html: sheetToHtml(table, pick), text: sheetToTsv(table, pick) };
}

import type { Fragment, Node as PmNode, Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { exportCellCss } from './sheetCellStyle';
import { cleanCellFormat } from './sheetFormat';
import type { SheetAlign } from './sheetTable';

/** Keep the ProseMirror slice for internal paste, but export only the saved formatting to Excel. */
export function copyNoteTables(view: EditorView, event: ClipboardEvent): boolean {
    const { selection } = view.state;
    if (selection.empty || !event.clipboardData) return false;
    const { dom, text } = view.serializeForClipboard(selection.content());
    if (!dom.querySelector('table')) return false;
    dom.querySelectorAll('table, colgroup').forEach(element => {
        if (element.tagName === 'COLGROUP') element.remove();
        else element.removeAttribute('style');
    });
    dom.querySelectorAll<HTMLTableCellElement>('td, th').forEach(cell => {
        const { fill, color, border, align } = cell.dataset;
        const css = exportCellCss(cleanCellFormat({ fill, color, border, align: (align || cell.style.textAlign) as SheetAlign }));
        cell.removeAttribute('class');
        if (css) cell.setAttribute('style', css);
        else cell.removeAttribute('style');
    });
    event.clipboardData.setData('text/html', dom.innerHTML);
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    return true;
}

/**
 * `text/plain` of a note-document copy. ProseMirror's default joins every block with blank lines,
 * which Excel pastes as one column; tables (whole or a cell selection) become TSV instead, other
 * blocks stay one paragraph per line. The `text/html` side is ProseMirror's own serializer, which
 * writes only the schema (cell format attributes), never the theme's computed colours.
 */
export function noteClipboardText(slice: Slice): string {
    const blocks: string[] = [];
    const rows: PmNode[] = [];
    const flushRows = () => { if (rows.length) blocks.push(rowsToTsv(rows.splice(0))); };
    eachChild(slice.content, node => {
        if (node.type.name === 'tableRow') { rows.push(node); return; }
        flushRows();
        if (node.type.name === 'table') { const tableRows: PmNode[] = []; eachChild(node.content, row => tableRows.push(row)); blocks.push(rowsToTsv(tableRows)); return; }
        blocks.push(blockText(node));
    });
    flushRows();
    return blocks.join('\n');
}

function eachChild(fragment: Fragment, visit: (node: PmNode) => void): void {
    fragment.forEach(node => visit(node));
}

function rowsToTsv(rows: PmNode[]): string {
    const covered = new Set<string>();
    return rows.map((row, r) => {
        const cells: string[] = [];
        let c = 0;
        const flushCovered = () => {
            while (covered.has(`${r}:${c}`)) { cells.push(''); c += 1; }
        };
        eachChild(row.content, cell => {
            flushCovered();
            const cs = Math.max(1, Number(cell.attrs.colspan) || 1);
            const rs = Math.max(1, Number(cell.attrs.rowspan) || 1);
            cells.push(tsvCell(blockText(cell)));
            for (let dr = 0; dr < rs; dr += 1) {
                for (let dc = 0; dc < cs; dc += 1) {
                    if (dr || dc) covered.add(`${r + dr}:${c + dc}`);
                }
            }
            for (let dc = 1; dc < cs; dc += 1) cells.push('');
            c += cs;
        });
        flushCovered();
        return cells.join('\t');
    }).join('\n');
}

/** Text of a block with hard breaks and nested paragraphs as "\n". */
function blockText(node: PmNode): string {
    if (node.isText) return node.text ?? '';
    if (node.type.name === 'hardBreak') return '\n';
    const parts: string[] = [];
    eachChild(node.content, child => parts.push(blockText(child)));
    return parts.join(node.isTextblock ? '' : '\n');
}

const tsvCell = (text: string): string => /[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

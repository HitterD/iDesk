import { BadRequestException } from '@nestjs/common';
import { NoteDocumentNode } from './entities/ticket-note.entity';
import { isValidBorder } from '../../../shared/core/validators/sheet-format.validator';

/**
 * Sized so one pasted sheet at the shared 10 000-cell cap (MAX_SHEET_CELLS) fits even as 10 000×1
 * coloured rows (~40 002 nodes / ~1.98M chars). Stays under the 2 MB (2 097 152 B) JSON body limit (main.ts).
 * The frontend checks the same numbers at paste time (notes/noteDocumentPaste.ts).
 */
export const MAX_DOCUMENT_CHARS = 2_000_000;
export const MAX_DOCUMENT_NODES = 50_000;
const MAX_DOCUMENT_DEPTH = 20;
const MAX_TABLE_SPAN = 50;
const MAX_COLUMN_WIDTH = 4_000;
/** fill / color / border: Excel cell format pasted into a table (frontend sheet/sheetTiptapCells.ts). */
const CELL_ATTRIBUTES = ['colspan', 'rowspan', 'colwidth', 'align', 'fill', 'color', 'border'];
const HEX_COLOR = /^#[0-9A-F]{6}$/;
const CELL_ALIGNMENTS = ['left', 'center', 'right'];
const NODE_ATTRIBUTES: Record<string, string[]> = {
    doc: [], paragraph: [], text: [], hardBreak: [], horizontalRule: [], blockquote: [],
    bulletList: [], orderedList: ['start', 'type'], listItem: [], heading: ['level'],
    codeBlock: ['language'], taskList: [], taskItem: ['checked'], image: ['attachmentId'],
    table: [], tableRow: [], tableHeader: CELL_ATTRIBUTES, tableCell: CELL_ATTRIBUTES,
};
const TABLE_BLOCK_CHILDREN = [
    'paragraph', 'heading', 'codeBlock', 'blockquote', 'horizontalRule',
    'bulletList', 'orderedList', 'taskList', 'image', 'table',
];
const TABLE_CHILDREN: Record<string, string[]> = {
    table: ['tableRow'],
    tableRow: ['tableHeader', 'tableCell'],
    tableHeader: TABLE_BLOCK_CHILDREN,
    tableCell: TABLE_BLOCK_CHILDREN,
};
const REQUIRED_CHILDREN = new Set(['table', 'tableRow', 'tableHeader', 'tableCell']);
const TABLE_PARTS = new Set(['tableRow', 'tableHeader', 'tableCell']);
const MARKS = new Set(['bold', 'italic', 'strike', 'code', 'underline']);

export function validateNoteDocument(value: unknown, attachmentIds: string[]): asserts value is NoteDocumentNode {
    if (JSON.stringify(value)?.length > MAX_DOCUMENT_CHARS) throw new BadRequestException('Dokumen terlalu besar.');
    const state = { count: 0, attachmentIds: new Set(attachmentIds) };
    validateNode(value, 0, state);
    if ((value as NoteDocumentNode).type !== 'doc') throw new BadRequestException('Dokumen tidak valid.');
}

function validateNode(value: unknown, depth: number, state: { count: number; attachmentIds: Set<string> }): void {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    if (depth > MAX_DOCUMENT_DEPTH || ++state.count > MAX_DOCUMENT_NODES) invalid();
    const node = value as NoteDocumentNode;
    if (!Object.prototype.hasOwnProperty.call(NODE_ATTRIBUTES, node.type)) invalid();
    if (Object.keys(node).some(key => !['type', 'text', 'attrs', 'marks', 'content'].includes(key))) invalid();
    validateAttributes(node, state.attachmentIds);
    if (node.text !== undefined && (node.type !== 'text' || typeof node.text !== 'string')) invalid();
    if (node.marks !== undefined) {
        if (!Array.isArray(node.marks)) invalid();
        for (const mark of node.marks) {
            if (!mark || !MARKS.has(mark.type) || Object.keys(mark).some(key => key !== 'type')) invalid();
        }
    }
    if (REQUIRED_CHILDREN.has(node.type) && (!Array.isArray(node.content) || node.content.length === 0)) invalid();
    if (node.content !== undefined) {
        if (!Array.isArray(node.content) || node.type === 'text' || node.type === 'image') invalid();
        for (const child of node.content) {
            validateNode(child, depth + 1, state);
            validateTableNesting(node.type, (child as NoteDocumentNode).type);
        }
    }
}

function validateTableNesting(parent: string, child: string): void {
    const allowed = TABLE_CHILDREN[parent];
    if (allowed ? !allowed.includes(child) : TABLE_PARTS.has(child)) invalid();
}

function validateAttributes(node: NoteDocumentNode, attachmentIds: Set<string>): void {
    const attrs = node.attrs ?? {};
    if (typeof attrs !== 'object' || Array.isArray(attrs)) invalid();
    if (Object.keys(attrs).some(key => !NODE_ATTRIBUTES[node.type].includes(key))) invalid();
    if (node.type === 'image' && (typeof attrs.attachmentId !== 'string' || !attachmentIds.has(attrs.attachmentId))) invalid();
    if (attrs.level !== undefined && ![1, 2, 3].includes(attrs.level as number)) invalid();
    if (attrs.start !== undefined && (!Number.isSafeInteger(attrs.start) || (attrs.start as number) < 1)) invalid();
    if (attrs.type !== undefined && attrs.type !== null && !['1', 'a', 'A', 'i', 'I'].includes(attrs.type as string)) invalid();
    if (attrs.checked !== undefined && typeof attrs.checked !== 'boolean') invalid();
    if (attrs.language !== undefined && attrs.language !== null && (typeof attrs.language !== 'string' || !/^[\w+-]{0,30}$/.test(attrs.language))) invalid();
    validateCellAttributes(attrs);
}

function validateCellAttributes(attrs: Record<string, unknown>): void {
    for (const key of ['colspan', 'rowspan']) {
        const span = attrs[key];
        if (span !== undefined && (!Number.isSafeInteger(span) || (span as number) < 1 || (span as number) > MAX_TABLE_SPAN)) invalid();
    }
    const widths = attrs.colwidth;
    if (widths !== undefined && widths !== null && (!Array.isArray(widths) || widths.length > MAX_TABLE_SPAN
        || widths.some(width => width !== null && (!Number.isSafeInteger(width) || width < 0 || width > MAX_COLUMN_WIDTH)))) invalid();
    if (attrs.align !== undefined && attrs.align !== null && !CELL_ALIGNMENTS.includes(attrs.align as string)) invalid();
    for (const key of ['fill', 'color']) {
        const color = attrs[key];
        if (color !== undefined && color !== null && !(typeof color === 'string' && HEX_COLOR.test(color))) invalid();
    }
    if (attrs.border !== undefined && attrs.border !== null && !isValidBorder(attrs.border)) invalid();
}

function invalid(): never {
    throw new BadRequestException('Struktur dokumen tidak valid.');
}

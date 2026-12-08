import { NoteDocumentNode } from './entities/ticket-note.entity';
import { NOTE_PREVIEW_MAX_LENGTH } from './ticket-note.constants';

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'codeBlock', 'blockquote', 'listItem', 'taskItem', 'tableRow']);
const GFM_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

export interface NoteDocumentSummary { previewText: string; hasTable: boolean }

/**
 * Plain-text card summary of a stored (already validated) TipTap document. Text is
 * returned verbatim — callers render it as text, never as HTML.
 */
export function summarizeNoteDocument(document: NoteDocumentNode | null | undefined): NoteDocumentSummary {
    const parts: string[] = [];
    const state = { hasTable: false, length: 0 };
    walk(document, parts, state);
    return { previewText: clip(parts.join(' ')), hasTable: state.hasTable };
}

/** Plain-text preview of a discussion message: GFM table pipes and divider rows are flattened. */
export function summarizeNoteMessage(content: string | null | undefined): string {
    const lines = (content ?? '').split(/\r?\n/).filter(line => !GFM_DIVIDER.test(line))
        .map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()).filter(Boolean).join(' · '));
    return clip(lines.filter(Boolean).join(' '));
}

function walk(node: NoteDocumentNode | null | undefined, parts: string[], state: { hasTable: boolean; length: number }): void {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'table') state.hasTable = true;
    if (node.type === 'text' && typeof node.text === 'string' && state.length <= NOTE_PREVIEW_MAX_LENGTH) {
        parts.push(node.text);
        state.length += node.text.length;
    }
    for (const child of node.content ?? []) {
        walk(child, parts, state);
        if (BLOCK_TYPES.has(child.type) || child.type === 'tableCell' || child.type === 'tableHeader') parts.push(' ');
    }
}

function clip(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    return normalized.length > NOTE_PREVIEW_MAX_LENGTH ? `${normalized.slice(0, NOTE_PREVIEW_MAX_LENGTH - 1).trimEnd()}…` : normalized;
}

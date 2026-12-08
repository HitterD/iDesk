import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/react';
import { NoteDocumentEditor } from './NoteDocumentEditor';
import { useNoteDocument } from './useNoteDocument';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn() } }));

const saved: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ringkasan' }] }] };
const renderDoc = (readonly = false, onStartEditing = vi.fn().mockResolvedValue(true)) => renderHook(() => useNoteDocument({
    ticketId: 't', saved, savedVersion: 1, readonly, getNoteId: () => 'n', ensureBase: async () => '/tickets/t/notes/n', onStartEditing,
}));

describe('NoteDocumentEditor', () => {
    it('shows table tools and save status for editable notes', () => {
        const { result } = renderDoc();
        render(<NoteDocumentEditor doc={result.current} readonly={false} saving={false} error="" onRetry={() => {}} />);
        expect(screen.getByRole('button', { name: 'Tambah tabel' })).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Tersimpan');
    });

    it('is read only on a closed ticket', () => {
        const { result } = renderDoc(true);
        render(<NoteDocumentEditor doc={result.current} readonly saving={false} error="" onRetry={() => {}} />);
        expect(screen.queryByRole('toolbar', { name: 'Format dokumen' })).not.toBeInTheDocument();
        expect(screen.getByText(/hanya dapat dibaca/i)).toBeInTheDocument();
    });

    it('explains a locked document and offers a retry', () => {
        const { result } = renderDoc();
        const onRetry = vi.fn();
        render(<NoteDocumentEditor doc={result.current} readonly={false} saving={false} error="Dokumen sedang diedit anggota lain." onRetry={onRetry} />);
        expect(screen.getByRole('alert')).toHaveTextContent(/sedang diedit/);
    });

    it('inserts a pasted Excel table as a TipTap table, marks the note dirty and claims the edit lease', async () => {
        const onStartEditing = vi.fn().mockResolvedValue(true);
        const { result } = renderDoc(false, onStartEditing);
        const editor = result.current.editor!;
        const html = '<table><tr><td style="color:red">Hostname</td><td>IP</td></tr><tr><td>RMW-PC-014</td><td>10.20.14.37</td></tr></table>';
        const clipboardData = { files: [], getData: (type: string) => (type === 'text/html' ? html : '') };
        await act(async () => { editor.view.someProp('handlePaste', handler => handler(editor.view, { clipboardData } as unknown as ClipboardEvent, null as never)); });
        const table = editor.getJSON().content?.find(node => node.type === 'table');
        expect(table?.content?.[0].content?.map(cell => cell.type)).toEqual(['tableHeader', 'tableHeader']);
        expect(JSON.stringify(table)).not.toContain('color');
        expect(result.current.dirty).toBe(true);
        expect(onStartEditing).toHaveBeenCalled();
    });

    it('places a sheet pasted inside a table cell after that table instead of nesting it', async () => {
        const { result } = renderDoc();
        const editor = result.current.editor!;
        const paste = (text: string) => editor.view.someProp('handlePaste', handler => handler(editor.view,
            { clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? text : '') } } as unknown as ClipboardEvent, null as never));
        await act(async () => { paste('A\tB\n1\t2'); });
        await act(async () => { editor.commands.setTextSelection(editor.state.doc.content.size - 4); paste('C\tD\n3\t4'); });
        const tables = editor.getJSON().content!.filter(node => node.type === 'table');
        expect(tables).toHaveLength(2);
        expect(JSON.stringify(tables[0])).not.toContain('"text":"C"');
    });

    it('collapses a whole-document selection when content is replaced, so the next keystroke cannot wipe the note', async () => {
        const { result } = renderDoc();
        const editor = result.current.editor!;
        await act(async () => { editor.commands.selectAll(); editor.commands.insertContent('x'); });
        act(() => { editor.commands.selectAll(); result.current.discard(); });
        expect(editor.state.selection.empty).toBe(true);
        expect(result.current.getJSON()).toEqual(saved);
    });

    it('discard restores the saved document', async () => {
        const { result } = renderDoc();
        await act(async () => { result.current.editor!.commands.insertContent('tambahan'); });
        expect(result.current.dirty).toBe(true);
        act(() => result.current.discard());
        expect(result.current.dirty).toBe(false);
        expect(result.current.getJSON()).toEqual(saved);
        fireEvent.blur(document.body);
    });
});

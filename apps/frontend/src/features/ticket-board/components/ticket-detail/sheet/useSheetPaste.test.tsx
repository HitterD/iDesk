import { act, renderHook } from '@testing-library/react';
import { useState, type ClipboardEvent as ReactClipboardEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { MAX_SHEET_STYLES } from './sheetFormat';
import type { SheetTable } from './sheetTable';
import { PASTE_AS_IMAGE_LABEL, TABLE_TOO_LONG_MESSAGE, TABLE_TOO_MANY_STYLES_MESSAGE, useSheetPaste } from './useSheetPaste';
import { EXCEL_HTML, EXCEL_TSV, excelPng, fakeClipboard } from './excelClipboard.fixture';

let toastSeq = 0;
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(() => `toast-${++toastSeq}`), warning: vi.fn(), dismiss: vi.fn() } }));

/** An HTML table where every cell carries its own fill, so each cell is one distinct style. */
const styledHtml = (styles: number): string => {
    const columns = 50;
    const rows = Array.from({ length: Math.ceil(styles / columns) }, (_, r) =>
        `<tr>${Array.from({ length: columns }, (_, c) => {
            const index = r * columns + c + 1;
            return index > styles ? '<td>x</td>' : `<td style="background:#${index.toString(16).padStart(6, '0')}">x</td>`;
        }).join('')}</tr>`);
    return `<table>${rows.join('')}</table>`;
};

const pasteEvent = (html: string, files: File[] = []) => ({
    clipboardData: fakeClipboard({ html, files }),
    preventDefault: vi.fn(),
}) as unknown as ReactClipboardEvent;

describe('useSheetPaste style cap', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('still pastes a table over the cap, but warns that the extra styles are dropped', () => {
        const { result } = renderHook(() => useSheetPaste());
        let claimed = false;
        act(() => { claimed = result.current.onPaste(pasteEvent(styledHtml(MAX_SHEET_STYLES + 4))); });
        expect(claimed).toBe(true);
        expect(result.current.table).not.toBeNull();
        expect(toast.warning).toHaveBeenCalledWith(TABLE_TOO_MANY_STYLES_MESSAGE);
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('stays quiet for a table at the cap', () => {
        const { result } = renderHook(() => useSheetPaste());
        act(() => { result.current.onPaste(pasteEvent(styledHtml(MAX_SHEET_STYLES))); });
        expect(result.current.table).not.toBeNull();
        expect(toast.warning).not.toHaveBeenCalled();
    });
});

describe('useSheetPaste with Excel html + tsv + png', () => {
    beforeEach(() => { vi.clearAllMocks(); });
    const excelEvent = () => ({ clipboardData: fakeClipboard({ html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] }), preventDefault: vi.fn() }) as unknown as ReactClipboardEvent;

    it('leaves image paste to the caller when it cannot attach images', () => {
        const { result } = renderHook(() => useSheetPaste());
        let claimed = true;
        act(() => { claimed = result.current.onPaste(excelEvent()); });
        expect(claimed).toBe(false);
        expect(result.current.table).toBeNull();
    });

    it('claims the table, ignores the picture and offers it through the toast action', () => {
        const onPasteImages = vi.fn();
        const { result } = renderHook(() => useSheetPaste({ onPasteImages }));
        const event = excelEvent();
        let claimed = false;
        act(() => { claimed = result.current.onPaste(event); });
        expect(claimed).toBe(true);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(result.current.table?.rows).toHaveLength(3);
        expect(onPasteImages).not.toHaveBeenCalled();

        const action = (vi.mocked(toast.info).mock.calls[0][1] as { action: { label: string; onClick: () => void } }).action;
        expect(action.label).toBe(PASTE_AS_IMAGE_LABEL);
        act(() => action.onClick());
        expect(result.current.table).toBeNull();
        expect(onPasteImages).toHaveBeenCalledWith([expect.objectContaining({ name: 'image.png', type: 'image/png' })]);
    });

    it('refuses at paste time a table whose message text would exceed 50 000 characters', () => {
        const long = 'x'.repeat(2_000);
        const rows = Array.from({ length: 30 }, () => `<tr><td>${long}</td><td>${long}</td></tr>`).join('');
        const { result } = renderHook(() => useSheetPaste());
        act(() => { result.current.onPaste(pasteEvent(`<table>${rows}</table>`)); });
        expect(toast.error).toHaveBeenCalledWith(TABLE_TOO_LONG_MESSAGE);
        expect(result.current.table).toBeNull();
    });

    it('withdraws and ignores "Tempel sebagai gambar" after another table is pasted', () => {
        const onPasteImages = vi.fn();
        const { result } = renderHook(() => useSheetPaste({ onPasteImages }));
        act(() => { result.current.onPaste(excelEvent()); });
        const firstToastId = vi.mocked(toast.info).mock.results[0].value;
        const firstAction = (vi.mocked(toast.info).mock.calls[0][1] as { action: { onClick: () => void } }).action;

        act(() => { result.current.onPaste(pasteEvent('<table><tr><td>Baru</td><td>2</td></tr></table>')); });
        expect(toast.dismiss).toHaveBeenCalledWith(firstToastId);

        act(() => firstAction.onClick());
        expect(result.current.table?.rows[0][0].text).toBe('Baru');
        expect(onPasteImages).not.toHaveBeenCalled();
    });

    it('withdraws and ignores "Tempel sebagai gambar" after clear/send even if the same table is pasted again', () => {
        const onPasteImages = vi.fn();
        const { result } = renderHook(() => useSheetPaste({ onPasteImages }));
        act(() => { result.current.onPaste(excelEvent()); });
        const firstToastId = vi.mocked(toast.info).mock.results[0].value;
        const firstAction = (vi.mocked(toast.info).mock.calls[0][1] as { action: { onClick: () => void } }).action;

        // Sending clears the composer, then the user pastes the same table again (e.g. without image).
        act(() => { result.current.clear(); });
        expect(toast.dismiss).toHaveBeenCalledWith(firstToastId);
        act(() => { result.current.onPaste(pasteEvent(EXCEL_HTML)); });

        act(() => firstAction.onClick());
        expect(result.current.table?.rows).toHaveLength(3);
        expect(onPasteImages).not.toHaveBeenCalled();
    });

    it('withdraws and ignores stale action when a controlled caller clears the table on send', () => {
        const onPasteImages = vi.fn();
        const { result } = renderHook(() => {
            const [table, setTable] = useState<SheetTable | null>(null);
            return { ...useSheetPaste({ table, onTableChange: setTable, onPasteImages }), setTable };
        });
        act(() => { result.current.onPaste(excelEvent()); });
        const firstToastId = vi.mocked(toast.info).mock.results[0].value;
        const firstAction = (vi.mocked(toast.info).mock.calls[0][1] as { action: { onClick: () => void } }).action;

        // Controlled composer (e.g. NoteComposer) clears draft.table directly without calling clear().
        act(() => { result.current.setTable(null); });
        expect(toast.dismiss).toHaveBeenCalledWith(firstToastId);

        act(() => { result.current.setTable({ rows: [[{ text: 'Pengganti' }, { text: '1' }]] }); });
        act(() => firstAction.onClick());
        expect(result.current.table?.rows[0][0].text).toBe('Pengganti');
        expect(onPasteImages).not.toHaveBeenCalled();
    });

    it('dismisses any pending toast when the composer unmounts', () => {
        const { result, unmount } = renderHook(() => useSheetPaste({ onPasteImages: vi.fn() }));
        act(() => { result.current.onPaste(excelEvent()); });
        const toastId = vi.mocked(toast.info).mock.results[0].value;
        unmount();
        expect(toast.dismiss).toHaveBeenCalledWith(toastId);
    });
});

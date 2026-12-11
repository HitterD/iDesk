import { act, renderHook } from '@testing-library/react';
import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { MAX_SHEET_STYLES } from './sheetFormat';
import { TABLE_TOO_MANY_STYLES_MESSAGE, useSheetPaste } from './useSheetPaste';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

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

const pasteEvent = (html: string) => ({
    clipboardData: { files: [], getData: (type: string) => (type === 'text/html' ? html : '') },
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

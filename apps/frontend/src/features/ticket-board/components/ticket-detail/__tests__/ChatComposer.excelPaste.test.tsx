import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { ChatComposer } from '../ChatComposer';
import { EXCEL_HTML, EXCEL_TSV, excelPng, excelSheetHtml, excelSheetTsv, fakeClipboard } from '../sheet/excelClipboard.fixture';
import { PASTE_AS_IMAGE_LABEL, TABLE_TOO_LARGE_MESSAGE } from '../sheet/useSheetPaste';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('@/features/ticket-board/hooks/useSavedReplies', () => ({ useSavedReplies: () => ({ data: [] }) }));

const onSend = vi.fn<(content: string, files: FileList | null) => Promise<void>>(() => Promise.resolve());

function renderComposer() {
    const inputRef = { current: null } as RefObject<HTMLTextAreaElement | null>;
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ChatComposer inputRef={inputRef} isStaff canAddInternalNote showCannedResponses={false} ticketVariables={{} as never}
                replyTo={null} onCancelReply={vi.fn()} onSend={onSend} onSendSticker={vi.fn()} />
        </QueryClientProvider>,
    );
    return screen.getByRole('textbox');
}

const paste = (target: Element, parts: Parameters<typeof fakeClipboard>[0]) =>
    act(() => { fireEvent.paste(target, { clipboardData: fakeClipboard(parts) }); });

/** The "Tempel sebagai gambar" action the last info toast offered. */
const pasteAsImageAction = () => {
    const call = vi.mocked(toast.info).mock.calls.at(-1);
    const action = (call?.[1] as { action?: { label: string; onClick: () => void } } | undefined)?.action;
    expect(action?.label).toBe(PASTE_AS_IMAGE_LABEL);
    return action!;
};

describe('ChatComposer: paste from Excel desktop (html + tsv + png)', () => {
    beforeEach(() => { vi.clearAllMocks(); });
    afterEach(cleanup);

    it('becomes a table, not an image attachment', () => {
        const box = renderComposer();
        paste(box, { html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });

        expect(screen.getByText(/Tabel 3 kolom × 3 baris/)).toBeInTheDocument();
        expect(screen.queryByText('image.png')).toBeNull();
        expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining('screenshot'));
        expect(toast.info).toHaveBeenCalledTimes(1);
    });

    it('drops hidden / filtered rows and the hidden column', () => {
        const box = renderComposer();
        paste(box, { html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });

        expect(screen.getByText('Kertas A4')).toBeInTheDocument();
        expect(screen.getByText('Tinta Hitam')).toBeInTheDocument();
        expect(screen.queryByText('Rahasia Tersembunyi')).toBeNull();
        expect(screen.queryByText('Baris Filter')).toBeNull();
        expect(screen.queryByText('Rak')).toBeNull();
        expect(screen.queryByText('R-01')).toBeNull();
    });

    it('"Tempel sebagai gambar" swaps the table for the picture from the same clipboard', () => {
        const box = renderComposer();
        paste(box, { html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });
        act(() => pasteAsImageAction().onClick());

        expect(screen.queryByText(/Tabel 3 kolom/)).toBeNull();
        expect(screen.getByText('image.png')).toBeInTheDocument();
        expect(toast.success).toHaveBeenCalledWith('1 screenshot ditempel');
    });

    it('sends the table as message text without any file', async () => {
        const box = renderComposer();
        paste(box, { html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Kirim' })); });

        const [content, files] = onSend.mock.calls[0];
        expect(files).toBeNull();
        expect(content).toContain('| Kertas A4 |');
        expect(content).not.toContain('Rahasia');
    });

    it('still attaches a pure screenshot (image without a table)', () => {
        const box = renderComposer();
        paste(box, { files: [excelPng()] });

        expect(screen.getByText('image.png')).toBeInTheDocument();
        expect(screen.queryByText(/Tabel \d+ kolom/)).toBeNull();
        expect(toast.success).toHaveBeenCalledWith('1 screenshot ditempel');
    });

    it('takes a 200 × 7 coloured sheet with its picture as one table', () => {
        const box = renderComposer();
        paste(box, { html: excelSheetHtml(200, 7), text: excelSheetTsv(200, 7), files: [excelPng()] });

        expect(screen.getByText(/Tabel 7 kolom × 200 baris/)).toBeInTheDocument();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('refuses a table over the cell cap at paste time, with a clear message', () => {
        const box = renderComposer();
        // TSV + picture (Sheets / Excel without HTML): parsing 10 500 HTML cells is slow in jsdom only.
        paste(box, { text: excelSheetTsv(1_500, 7), files: [excelPng()] });

        expect(toast.error).toHaveBeenCalledWith(TABLE_TOO_LARGE_MESSAGE);
        expect(screen.queryByText(/Tabel \d+ kolom/)).toBeNull();
        expect(screen.queryByText('image.png')).toBeNull();
    });

    it('ignores stale "Tempel sebagai gambar" after sending and pasting another table', async () => {
        const box = renderComposer();
        paste(box, { html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });
        const staleAction = pasteAsImageAction();

        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Kirim' })); });
        paste(box, { html: '<table><tr><td>Col1</td><td>Col2</td></tr><tr><td>Baru</td><td>2</td></tr></table>' });
        act(() => staleAction.onClick());

        expect(screen.getByText(/Tabel 2 kolom × 1 baris/)).toBeInTheDocument();
        expect(screen.queryByText('image.png')).toBeNull();
    });

    it('renders preview without synthetic row-number gutter and keeps selected empty rows', () => {
        const box = renderComposer();
        const html = `<html><body><table><!--StartFragment-->
            <tr><td style="font-weight:700">NO</td><td colspan="2" style="font-weight:700">DEVICE</td></tr>
            <tr><td>1</td><td>DEV-1</td><td>OK</td></tr>
            <tr><td></td><td></td><td></td></tr>
            <tr><td colspan="2">TOTAL</td><td>1</td></tr>
        <!--EndFragment--></table></body></html>`;
        paste(box, { html, text: 'NO\tDEVICE\t\r\n1\tDEV-1\tOK\r\n\t\t\r\nTOTAL\t\t1\r\n', files: [excelPng()] });

        expect(screen.getByText(/Tabel 3 kolom × 4 baris/)).toBeInTheDocument();
        expect(document.querySelector('.sheet-rn')).toBeNull();
        expect(document.querySelectorAll('.sheet-tbl tbody tr')).toHaveLength(4);
    });
});

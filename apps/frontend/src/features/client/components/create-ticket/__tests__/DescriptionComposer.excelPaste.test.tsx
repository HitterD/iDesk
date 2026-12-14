import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { DescriptionComposer } from '../DescriptionComposer';
import { EXCEL_HTML, EXCEL_TSV, excelPng, fakeClipboard } from '@/features/ticket-board/components/ticket-detail/sheet/excelClipboard.fixture';
import { PASTE_AS_IMAGE_LABEL } from '@/features/ticket-board/components/ticket-detail/sheet/useSheetPaste';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn(), success: vi.fn() } }));

/** The create-ticket page wiring: unclaimed pastes attach their files, as BentoCreateTicketPage does. */
function Harness({ onValue }: { onValue: (value: string) => void }) {
    const [value, setValue] = useState('');
    const [files, setFiles] = useState<File[]>([]);
    const addFiles = (picked: File[]) => setFiles(prev => [...prev, ...picked]);
    return <DescriptionComposer id="desc" textareaRef={{ current: null }} fileInputRef={{ current: null }} value={value}
        placeholder="Detail" files={files} previews={new Map()}
        onChange={next => { setValue(next); onValue(next); }}
        onPaste={e => addFiles(Array.from(e.clipboardData.files))}
        onPasteImages={addFiles} onDropFiles={addFiles} onFileInput={vi.fn()} onRemoveFile={vi.fn()} onPreview={vi.fn()} />;
}

const paste = (parts: Parameters<typeof fakeClipboard>[0]) =>
    act(() => { fireEvent.paste(screen.getByRole('textbox'), { clipboardData: fakeClipboard(parts) }); });

describe('DescriptionComposer: paste from Excel desktop (html + tsv + png)', () => {
    let value = '';
    beforeEach(() => { vi.clearAllMocks(); value = ''; render(<Harness onValue={next => { value = next; }} />); });
    afterEach(cleanup);

    it('keeps the table in the description and attaches no file', () => {
        paste({ html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });

        expect(screen.getByText(/Tabel 3 kolom × 3 baris/)).toBeInTheDocument();
        expect(screen.queryByText('image.png')).toBeNull();
        expect(value).toContain('| Kertas A4 |');
        expect(value).not.toContain('Rahasia Tersembunyi');
        expect(value).not.toContain('Baris Filter');
        expect(value).not.toContain('R-01');
    });

    it('"Tempel sebagai gambar" swaps the table for the picture', () => {
        paste({ html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });
        const action = (vi.mocked(toast.info).mock.calls.at(-1)?.[1] as { action: { label: string; onClick: () => void } }).action;
        expect(action.label).toBe(PASTE_AS_IMAGE_LABEL);
        act(() => action.onClick());

        expect(screen.queryByText(/Tabel 3 kolom/)).toBeNull();
        expect(screen.getByText('image.png')).toBeInTheDocument();
        expect(value).toBe('');
    });

    it('still attaches a pure screenshot', () => {
        paste({ files: [excelPng()] });

        expect(screen.getByText('image.png')).toBeInTheDocument();
        expect(screen.queryByText(/Tabel \d+ kolom/)).toBeNull();
    });

    it('renders Detail masalah preview without synthetic gutter and keeps selected empty rows/columns', () => {
        const html = `<table><!--StartFragment-->
            <tr><td colspan="2" style="background:#DDEBF7">TOTAL DEVICE</td><td>Target</td><td></td></tr>
            <tr><td>All</td><td>1</td><td>2</td><td></td></tr>
        <!--EndFragment--></table>`;
        paste({ html, text: 'TOTAL DEVICE\t\tTarget\t\r\nAll\t1\t2\t\r\n', files: [excelPng()] });

        expect(screen.getByText(/Tabel 4 kolom × 2 baris/)).toBeInTheDocument();
        expect(document.querySelector('.sheet-rn')).toBeNull();
        expect(value).toContain('| TOTAL DEVICE |  | Target |  |');
    });
});

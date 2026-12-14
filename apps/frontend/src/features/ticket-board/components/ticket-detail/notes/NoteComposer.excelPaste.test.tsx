import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { NoteComposer } from './NoteComposer';
import { EXCEL_HTML, EXCEL_TSV, excelPng, fakeClipboard } from '../sheet/excelClipboard.fixture';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const paste = (parts: Parameters<typeof fakeClipboard>[0]) => act(() => {
    fireEvent.paste(screen.getByRole('textbox', { name: 'Tulis pesan diskusi' }), { clipboardData: fakeClipboard(parts) });
});

describe('NoteComposer (Diskusi Catatan Internal): paste from Excel desktop', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        render(<NoteComposer base="/tickets/t/notes/n" userId="me" members={[]} onSent={vi.fn(() => Promise.resolve())} onError={vi.fn()} />);
    });
    afterEach(cleanup);

    it('html + tsv + png becomes a table, without an image attachment', () => {
        paste({ html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });

        expect(screen.getByText(/Tabel 3 kolom × 3 baris/)).toBeInTheDocument();
        expect(screen.queryByText('image.png')).toBeNull();
        expect(screen.queryByText('Rahasia Tersembunyi')).toBeNull();
    });

    it('"Tempel sebagai gambar" swaps in the picture', () => {
        paste({ html: EXCEL_HTML, text: EXCEL_TSV, files: [excelPng()] });
        act(() => (vi.mocked(toast.info).mock.calls.at(-1)?.[1] as { action: { onClick: () => void } }).action.onClick());

        expect(screen.queryByText(/Tabel 3 kolom/)).toBeNull();
        expect(screen.getByText('image.png')).toBeInTheDocument();
    });

    it('still attaches a pure screenshot', () => {
        paste({ files: [excelPng()] });
        expect(screen.getByText('image.png')).toBeInTheDocument();
    });
});

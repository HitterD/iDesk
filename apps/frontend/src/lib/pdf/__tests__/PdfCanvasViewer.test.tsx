import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const destroy = vi.fn(async () => undefined);
let release: (() => void) | null = null;

vi.mock('pdfjs-dist', () => ({
    GlobalWorkerOptions: {},
    getDocument: () => ({
        promise: new Promise((resolve) => {
            release = () => resolve({ numPages: 1, destroy, getPage: vi.fn() });
        }),
    }),
}));

import { PdfCanvasViewer } from '../PdfCanvasViewer';

afterEach(() => { cleanup(); destroy.mockClear(); release = null; });

describe('PdfCanvasViewer cleanup', () => {
    it('destroys a document that finishes loading after the viewer was unmounted', async () => {
        const { unmount } = render(<PdfCanvasViewer data={new ArrayBuffer(8)} label="pdf" />);
        await vi.waitFor(() => expect(release).not.toBeNull());
        unmount();
        release?.();
        await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    });
});

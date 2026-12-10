const CLEANUP_MS = 60_000;
const PRINT_SCALE = 2;

/**
 * Prints PDF bytes without the browser's PDF plugin: pages are drawn by pdfjs-dist into images that a hidden iframe
 * (plain HTML, one image per A4 page) prints. Nothing opens in a new tab.
 */
export async function printPdfData(data: ArrayBuffer): Promise<void> {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
    const images: string[] = [];
    try {
        for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
            const page = await doc.getPage(pageNo);
            const viewport = page.getViewport({ scale: PRINT_SCALE });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas tidak tersedia');
            await page.render({ canvasContext: context, viewport }).promise;
            images.push(canvas.toDataURL('image/png'));
        }
    } finally {
        await doc.destroy();
    }
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = `<!doctype html><html><head><style>@page{size:A4;margin:0}html,body{margin:0}img{display:block;width:100%;page-break-after:always}</style></head><body>${images.map((src) => `<img src="${src}" alt="">`).join('')}</body></html>`;
    frame.onload = () => {
        try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { /* the user can still download it */ }
    };
    document.body.appendChild(frame);
    setTimeout(() => frame.remove(), CLEANUP_MS);
}

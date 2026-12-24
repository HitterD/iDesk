import { browserQrDeps } from '../qrReader';
import { findFormCells, type FormCells } from './findPosition';

/** One stored file of the signed form, in upload order. */
export interface SignedFile { data: ArrayBuffer; mimeType: string }
export interface SignedFormReading {
    /** Where the server may print; missing when the lines are not clear enough (it then makes two pages). */
    position?: FormCells & { page: number };
    /** What the QR on the paper says; null when it cannot be read. */
    qr: string | null;
}

/** About 200 dpi on A4: enough for the hairlines, still quick on a phone. */
const SHORT_SIDE_PX = 1654;
/** The server refuses longer files too. */
const MAX_PAGES = 12;
const PDF_TYPE = 'application/pdf';

function blankCanvas(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width);
    canvas.height = Math.round(height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas tidak tersedia');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, context };
}

/** Every page as it is displayed (its own rotation, and a phone's EXIF turn, applied), in the order the server joins them. */
async function* pagesOf(files: readonly SignedFile[]): AsyncGenerator<HTMLCanvasElement> {
    for (const file of files) {
        if (file.mimeType !== PDF_TYPE) {
            const image = await createImageBitmap(new Blob([file.data], { type: file.mimeType }), { imageOrientation: 'from-image' });
            const scale = SHORT_SIDE_PX / Math.min(image.width, image.height);
            const { canvas, context } = blankCanvas(image.width * scale, image.height * scale);
            context.imageSmoothingQuality = 'high';
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            image.close();
            yield canvas;
            continue;
        }
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        // pdf.js hands the bytes to its worker: give it a copy.
        const doc = await pdfjs.getDocument({ data: new Uint8Array(file.data.slice(0)) }).promise;
        try {
            for (let n = 1; n <= doc.numPages; n++) {
                const page = await doc.getPage(n);
                const natural = page.getViewport({ scale: 1 });
                const viewport = page.getViewport({ scale: SHORT_SIDE_PX / Math.min(natural.width, natural.height) });
                const { canvas, context } = blankCanvas(viewport.width, viewport.height);
                await page.render({ canvasContext: context, viewport }).promise;
                yield canvas;
            }
        } finally {
            void doc.destroy();
        }
    }
}

/** Reads the stored form in the browser: where its cells are, and what its QR says. A form that cannot be read is not an error. */
export async function readSignedForm(files: readonly SignedFile[], withAccess: boolean): Promise<SignedFormReading> {
    const reading: SignedFormReading = { qr: null };
    try {
        const { decodeCanvas } = await browserQrDeps();
        let index = 0;
        for await (const canvas of pagesOf(files)) {
            if (!reading.position) {
                const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
                const cells = findFormCells(image, withAccess);
                if (cells) reading.position = { page: index, ...cells };
            }
            // zxing throws when a page has no code.
            reading.qr ??= await decodeCanvas(canvas).catch(() => null);
            index += 1;
            if ((reading.position && reading.qr) || index >= MAX_PAGES) break;
        }
    } catch (err) {
        console.warn('Form ber-TTD tidak bisa dibaca di browser:', (err as Error).message);
    }
    return reading;
}

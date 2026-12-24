import { randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';

export const FINAL_PDF_DIR = 'request-final-pdfs';
const PDF_NAME = /^[0-9a-f-]{36}\.pdf$/i;
const SEALED_NAME = /^[0-9a-f-]{36}\.pdf\.enc$/i;
const directory = (): string => join(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'), FINAL_PDF_DIR);

/** A unique name prevents reusing an orphan if the transaction rolls back after writing the file. */
export const storeFinalPdf = (buffer: Buffer): Promise<string> => store(`${randomUUID()}.pdf`, buffer);

/** The copy with the password: the caller hands over bytes that are already encrypted. */
export const storeSealedPdf = (sealed: Buffer): Promise<string> => {
    if (sealed.subarray(0, 4).toString('latin1') === '%PDF') throw new Error('Salinan ber-password harus terenkripsi');
    return store(`${randomUUID()}.pdf.enc`, sealed);
};

async function store(name: string, buffer: Buffer): Promise<string> {
    const dir = directory();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, name), buffer, { flag: 'wx', mode: 0o600 });
    return name;
}

export async function readFinalPdf(name: string): Promise<Buffer> {
    if (!PDF_NAME.test(name)) throw new Error('Nama salinan PDF tidak valid');
    return readFile(join(directory(), name));
}

export async function readSealedPdf(name: string): Promise<Buffer> {
    if (!SEALED_NAME.test(name)) throw new Error('Nama salinan PDF tidak valid');
    return readFile(join(directory(), name));
}

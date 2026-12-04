import { randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';

export const FINAL_PDF_DIR = 'request-final-pdfs';
const PDF_NAME = /^[0-9a-f-]{36}\.pdf$/i;
const directory = (): string => join(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'), FINAL_PDF_DIR);

/** A unique name prevents reusing an orphan if the transaction rolls back after writing the file. */
export async function storeFinalPdf(buffer: Buffer): Promise<string> {
    const name = `${randomUUID()}.pdf`;
    const dir = directory();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, name), buffer, { flag: 'wx', mode: 0o600 });
    return name;
}

export async function readFinalPdf(name: string): Promise<Buffer> {
    if (!PDF_NAME.test(name)) throw new Error('Nama salinan PDF tidak valid');
    return readFile(join(directory(), name));
}

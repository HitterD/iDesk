import * as PDFDocument from 'pdfkit';
import { PDFDocument as PdfLib } from 'pdf-lib';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { EFormStatus, EFormType, type EFormRequest } from '../../eform-request/entities/eform-request.entity';
import type { SignedFormPosition } from './signed-form-position';

/** Test help: a paper form made by the real template, with the place of its cells taken from what the template drew. */
export const A4 = { width: 595.28, height: 841.89 };

export const paperRequest = (over: Partial<EFormRequest> = {}): EFormRequest => ({
    id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_ICT, approvalMode: 'PAPER_UPLOAD', requesterId: 'req-1',
    requesterName: 'BUDI CONTOH', requesterEmail: 'budi.contoh@example.com', requesterJobTitle: 'Staff', requesterDepartment: 'DEPT CONTOH',
    documentNumber: 'F/ICT/04/9999', createdAt: new Date('2026-12-04T03:00:00Z'), signatures: [], approvals: [],
    formData: { kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', alasan: 'Contoh', divisi: 'DIVISI CONTOH' },
    ...over,
} as unknown as EFormRequest);

type Box = [number, number, number, number];
/** Moves a point of the original form (points, y down) to a fraction of the scanned page. */
export type Warp = (x: number, y: number) => [number, number];
export const flat: Warp = (x, y) => [x / A4.width, y / A4.height];
/** The form turned `deg` clockwise around the page centre. */
export const tilted = (deg: number): Warp => (x, y) => {
    const a = (deg * Math.PI) / 180;
    const [dx, dy] = [x - A4.width / 2, y - A4.height / 2];
    return flat(A4.width / 2 + dx * Math.cos(a) - dy * Math.sin(a), A4.height / 2 + dx * Math.sin(a) + dy * Math.cos(a));
};

export const positionOf = (cells: Record<string, Box>, warp: Warp = flat): SignedFormPosition => {
    const at = ([x, y, w, h]: Box) => ({ quad: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].flatMap(([px, py]) => warp(px, py)) });
    return { page: 0, ...Object.fromEntries(Object.entries(cells).map(([name, box]) => [name, at(box)])) } as unknown as SignedFormPosition;
};

export async function paperForm(over: Partial<EFormRequest> = {}): Promise<{ pdf: Buffer; cells: Record<string, Box> }> {
    const proto = (PDFDocument as unknown as { prototype: Record<string, (...args: unknown[]) => unknown> }).prototype;
    const { rect, text } = proto;
    const labels = new Map<string, [number, number]>();
    const boxes: Box[] = [];
    proto.rect = function (this: unknown, ...args: unknown[]) { boxes.push(args as Box); return rect.apply(this, args); };
    proto.text = function (this: unknown, ...args: unknown[]) {
        if (typeof args[1] === 'number') labels.set(String(args[0]), [args[1], args[2] as number]);
        return text.apply(this, args);
    };
    try {
        const pdf = await new EFormPdfService().generatePdf(paperRequest(over), undefined, { qrText: '999999-TST-0001/v1', version: 1 });
        const top = (label: string) => labels.get(label)![1] - 3;
        const row = (label: string, next: string): Box => [297.5, top(label), 262.5, top(next) - top(label)];
        const ictTop = labels.get('Akses Dibuat Pada:')![1] - 2;
        const ict = boxes.filter((b) => b[0] === 115 && b[1] >= ictTop - 0.1);
        return {
            pdf,
            cells: {
                number: [415, 32, 145, 12],
                server: row('IP Server:', 'Username:'), username: row('Username:', 'Password:'), password: row('Password:', 'Divisi:'),
                grantedOn: ict[0], grantedBy: ict[1], signature: ict[2],
            },
        };
    } finally {
        proto.rect = rect;
        proto.text = text;
    }
}

/** Every readable text of a PDF with its place (points from the top-left of the page), page by page. */
export async function readText(pdf: Buffer): Promise<Array<Array<{ str: string; x: number; y: number }>>> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const pdfParse = require('pdf-parse');
    const pages: Array<Array<{ str: string; x: number; y: number }>> = [];
    // pdf-parse's old pdf.js misreads a Buffer that shares Node's pool (64 KB since Node 24.24): give it its own memory.
    await pdfParse(Buffer.from(new Uint8Array(pdf).buffer), {
        pagerender: async (page: any) => {
            const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: true });
            pages[page.pageIndex] = content.items.map((i: any) => ({ str: i.str, x: i.transform[4], y: page.view[3] - i.transform[5] }));
            return '';
        },
    });
    return pages;
}

/** All bytes of a PDF with its streams unpacked: what someone digging in the file could find. */
export async function unpacked(pdf: Buffer): Promise<string> {
    const { decodePDFRawStream, PDFRawStream } = await import('pdf-lib');
    const doc = await PdfLib.load(pdf);
    const streams = doc.context.enumerateIndirectObjects().map(([, object]) => {
        if (!(object instanceof PDFRawStream)) return object.toString();
        try { return Buffer.from(decodePDFRawStream(object).decode()).toString('latin1'); } catch { return ''; }
    });
    return streams.join('\n');
}

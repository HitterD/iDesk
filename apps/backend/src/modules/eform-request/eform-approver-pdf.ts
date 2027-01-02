import { Logger } from '@nestjs/common';
import { approverLabels } from '../request-flow/domain/approver-labels';
import type { ApprovalStep } from '../request-flow/domain/approval-phase';
import { isVpn2027, omittedSigners, type NamedSigners, type SignerRuleVersion } from '../request-flow/domain/signer-policy';
import {
    fitApproverText,
    VPN_2027_COLON_W,
    VPN_2027_LABEL_X,
    VPN_2027_PAD_X,
    VPN_2027_TEXT_W,
} from './eform-approver-text-fit';
import { EFormType, type EFormRequest } from './entities/eform-request.entity';

const logger = new Logger('EformApproverPdf');

/** Name + job title of one signer as picked on the form (registered user or typed by hand). */
export interface ApproverSnapshot { name?: string | null; jobTitle?: string | null }
export interface ApproverSnapshots {
    manager?: ApproverSnapshot | null;
    kadiv?: ApproverSnapshot | null;
    gm?: ApproverSnapshot | null;
    /** Signers left out on purpose (legacy 2-column requests only). */
    omitted?: readonly ApprovalStep[];
    /** `'VPN_2027'` always prints 3 columns (Kadep | Kadiv | GM) with neutral signature notes. */
    layout?: SignerRuleVersion | null;
}

/** The signers picked on the form (stored on the request flow), as printed under the signature lines. */
export function approversOfFlow(
    flow: NamedSigners & { managerJobTitle?: string | null; kadivJobTitle?: string | null; gmJobTitle?: string | null },
): ApproverSnapshots {
    if (isVpn2027(flow)) {
        return {
            manager: { name: flow.managerName, jobTitle: flow.managerJobTitle },
            kadiv: { name: flow.kadivName, jobTitle: flow.kadivJobTitle },
            gm: { name: flow.gmName, jobTitle: flow.gmJobTitle },
            omitted: [],
            layout: 'VPN_2027',
        };
    }
    return {
        manager: { name: flow.managerName, jobTitle: flow.managerJobTitle },
        gm: { name: flow.gmName, jobTitle: flow.gmJobTitle },
        omitted: omittedSigners(flow),
    };
}

export const APPROVER_BLOCK_HEIGHT = 92;
const SIGN_SPACE = 40;
const LABEL_X = 38;
const DOTS = '..............................';
const DOTS_SHORT = '......................';
const MANUAL_SIGNED = 'Ditandatangani manual';
/** Printed where a signature is, when the signed form itself follows in the same file. */
export const signaturePageNote = (page: number, neutral = false): string =>
    (neutral ? `TTD: lihat halaman ${page}` : `TTD basah: lihat halaman ${page}`);
export const wetSignatureNote = (page: number): string => signaturePageNote(page, false);
const SIGNATURE_FIT: [number, number] = [90, SIGN_SPACE - 6];
const PAD_X = 24;

type SignerSlot = 'MANAGER' | 'KADIV' | 'GM';
interface Signer { title: string; name: string; jobTitle: string; signatureData: string | null; paper: boolean; paperNote: string; signedAt: Date | string | null }

const pad = (n: number): string => String(n).padStart(2, '0');
function formatDate(value: Date | string | null): string {
    if (!value) return DOTS;
    const d = typeof value === 'string' ? new Date(value) : value;
    return Number.isNaN(d.getTime()) ? DOTS : `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** Synology NAS goes straight to IT. VPN_2027 always prints all 3 columns (even empty / GM+). Legacy drops omitted columns. */
export function needsApproverBlock(formType: EFormType, picked?: ApproverSnapshots): boolean {
    if (formType === EFormType.SYNOLOGY_NAS) return false;
    if (picked?.layout === 'VPN_2027') return true;
    return (picked?.omitted?.length ?? 0) < 2;
}

function signerOf(
    request: EFormRequest,
    step: SignerSlot,
    title: string,
    picked?: ApproverSnapshot | null,
    scanPage?: number,
    neutralNote = false,
): Signer {
    const signature = request.signatures?.find((s) => (
        step === 'MANAGER'
            ? s.signerRole === 'MANAGER' || s.signerRole === 'MANAGER_1'
            : step === 'KADIV'
            ? s.signerRole === 'KADIV'
            : s.signerRole === 'GM'
    ));
    const gmPaper = step === 'GM' && Boolean(request.gmApprovedAt) && !signature;
    const image = signature?.signatureData?.startsWith('data:image') ? signature.signatureData : null;
    const signed = Boolean(signature) || gmPaper;
    const name = picked?.name?.trim() || signature?.signerName || '';
    const jobTitle = picked?.jobTitle?.trim() || signature?.signer?.jobTitle || '';
    // On VPN_2027 empty columns stay blank on TWO_PAGE PDFs instead of pointing to a signature that isn't there.
    const showPaperNote = neutralNote ? (signed || (scanPage !== undefined && Boolean(name || jobTitle))) : (signed || scanPage !== undefined);
    return {
        title,
        name,
        jobTitle,
        signatureData: image,
        paper: showPaperNote && !image,
        paperNote: scanPage === undefined ? MANUAL_SIGNED : signaturePageNote(scanPage, neutralNote),
        signedAt: signature?.signedAt ?? (gmPaper ? request.gmApprovedAt : null),
    };
}

function drawSignatureArea(doc: PDFKit.PDFDocument, signer: Signer, left: number, y: number, inner: number, requestId: string): number {
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#000000').text(signer.title, left, y, { width: inner, align: 'center' });
    if (signer.signatureData) {
        try {
            const png = Buffer.from(signer.signatureData.replace(/^data:image\/\w+;base64,/, ''), 'base64');
            doc.image(png, left + (inner - SIGNATURE_FIT[0]) / 2, y + 12, { fit: SIGNATURE_FIT, align: 'center', valign: 'center' });
        } catch (err) {
            logger.warn(`Tanda tangan PDF E-Form ${requestId} tidak dapat dirender: ${(err as Error).message}`);
        }
    } else if (signer.paper) {
        doc.font('Helvetica-Oblique').fontSize(7).fillColor('#334155').text(signer.paperNote, left, y + SIGN_SPACE - 14, { width: inner, align: 'center' });
    }
    const lineY = y + SIGN_SPACE + 8;
    doc.moveTo(left, lineY).lineTo(left + inner, lineY).dash(2, { space: 2 }).stroke('#64748B').undash();
    return lineY;
}

function drawSigner(doc: PDFKit.PDFDocument, signer: Signer, left: number, y: number, inner: number, requestId: string): void {
    const lineY = drawSignatureArea(doc, signer, left, y, inner, requestId);
    const date = signer.signatureData || signer.paper ? formatDate(signer.signedAt) : DOTS;
    const rows: Array<[string, string]> = [['Nama', signer.name || DOTS], ['Jabatan', signer.jobTitle || DOTS], ['Tanggal', date]];
    rows.forEach(([label, value], index) => {
        const rowY = lineY + 6 + index * 13;
        doc.font('Helvetica').fontSize(7.5).fillColor('#000000').text(`${label}`, left, rowY, { width: LABEL_X, lineBreak: false });
        doc.text(`: ${value}`, left + LABEL_X, rowY, { width: inner - LABEL_X, height: 10, ellipsis: true, lineBreak: false });
    });
}

function drawSigner2027(doc: PDFKit.PDFDocument, signer: Signer, left: number, y: number, inner: number, requestId: string): void {
    const lineY = drawSignatureArea(doc, signer, left, y, inner, requestId);
    const date = signer.signatureData || signer.paper ? formatDate(signer.signedAt) : DOTS_SHORT;
    const rows: Array<[string, string, boolean]> = [
        ['Nama', signer.name || DOTS_SHORT, Boolean(signer.name)],
        ['Jabatan', signer.jobTitle || DOTS_SHORT, Boolean(signer.jobTitle)],
        ['Tanggal', date, false],
    ];
    let rowY = lineY + 5;
    for (const [label, value, isMeasured] of rows) {
        doc.font('Helvetica').fontSize(7.5).fillColor('#000000').text(label, left, rowY, { width: VPN_2027_LABEL_X, lineBreak: false });
        doc.text(':', left + VPN_2027_LABEL_X, rowY, { width: VPN_2027_COLON_W, lineBreak: false });
        if (!isMeasured) {
            doc.text(value, left + VPN_2027_LABEL_X + VPN_2027_COLON_W, rowY, { width: VPN_2027_TEXT_W, lineBreak: false });
            rowY += 13;
            continue;
        }
        const fit = fitApproverText(value, VPN_2027_TEXT_W, doc);
        if (!fit.fits) {
            logger.warn(`Teks penandatangan VPN_2027 melebihi batas 6 pt x 2 baris pada E-Form ${requestId}`);
        }
        const rendered = fit.lines.join('\n');
        doc.font('Helvetica').fontSize(fit.fontSize).fillColor('#000000')
            .text(rendered, left + VPN_2027_LABEL_X + VPN_2027_COLON_W, rowY, { width: VPN_2027_TEXT_W, lineBreak: false });
        const usedH = fit.lines.length > 1 ? doc.heightOfString(rendered, { width: VPN_2027_TEXT_W }) + 0.5 : 13;
        rowY += Math.max(13, usedH);
    }
}

/**
 * The one approver block of every F-ICT-04.
 * - Legacy / non-VPN: two columns without an outer box; omitted signers are dropped.
 * - VPN_2027: always three columns (Kadep | Kadiv | GM) with PAD_X = 10 pt, colW = 175 pt, 7.5 -> 6 pt x 2 lines.
 * Returns the y below the block (`y + APPROVER_BLOCK_HEIGHT`, unchanged at 92 pt).
 */
export function drawApproverBlock(
    doc: PDFKit.PDFDocument, request: EFormRequest, picked: ApproverSnapshots | undefined, x: number, y: number, width: number,
    scanPage?: number,
): number {
    if (picked?.layout === 'VPN_2027') {
        const labels = approverLabels({ kind: 'EFORM', formType: request.formType, signerRuleVersion: 'VPN_2027' });
        const signers: Signer[] = [
            signerOf(request, 'MANAGER', labels.step.MANAGER, picked.manager, scanPage, true),
            signerOf(request, 'KADIV', labels.kadiv ?? 'Kadiv', picked.kadiv, scanPage, true),
            signerOf(request, 'GM', labels.step.GM, picked.gm, scanPage, true),
        ];
        const colW = width / 3;
        const inner = colW - VPN_2027_PAD_X * 2;
        signers.forEach((signer, index) => drawSigner2027(doc, signer, x + colW * index + VPN_2027_PAD_X, y, inner, request.id));
        return y + APPROVER_BLOCK_HEIGHT;
    }

    const { step } = approverLabels({ kind: 'EFORM', formType: request.formType });
    const signers = [
        { slot: 'MANAGER' as const, signer: signerOf(request, 'MANAGER', step.MANAGER, picked?.manager, scanPage) },
        { slot: 'GM' as const, signer: signerOf(request, 'GM', step.GM, picked?.gm, scanPage) },
    ].filter(({ slot }) => !picked?.omitted?.includes(slot));
    const colW = width / 2;
    const left = x + (width - colW * signers.length) / 2;
    signers.forEach(({ signer }, index) => drawSigner(doc, signer, left + colW * index + PAD_X, y, colW - PAD_X * 2, request.id));
    return y + APPROVER_BLOCK_HEIGHT;
}

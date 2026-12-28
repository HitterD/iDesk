import { Logger } from '@nestjs/common';
import { approverLabels } from '../request-flow/domain/approver-labels';
import type { ApprovalStep } from '../request-flow/domain/approval-phase';
import { omittedSigners, type NamedSigners } from '../request-flow/domain/signer-policy';
import { EFormType, type EFormRequest } from './entities/eform-request.entity';

const logger = new Logger('EformApproverPdf');

/** Name + job title of one signer as picked on the form (registered user or typed by hand). */
export interface ApproverSnapshot { name?: string | null; jobTitle?: string | null }
export interface ApproverSnapshots {
    manager?: ApproverSnapshot | null;
    gm?: ApproverSnapshot | null;
    /** Signers left out on purpose: no column at all, instead of an empty one to fill in by hand. */
    omitted?: readonly ApprovalStep[];
}

/** The signers picked on the form (stored on the request flow), as printed under the signature lines. */
export function approversOfFlow(
    flow: NamedSigners & { managerJobTitle?: string | null; gmJobTitle?: string | null },
): ApproverSnapshots {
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
const MANUAL_SIGNED = 'Ditandatangani manual';
/** Printed where a wet signature is, when the signed form itself follows in the same file. */
export const wetSignatureNote = (page: number): string => `TTD basah: lihat halaman ${page}`;
const SIGNATURE_FIT: [number, number] = [90, SIGN_SPACE - 6];
const PAD_X = 24;

interface Signer { title: string; name: string; jobTitle: string; signatureData: string | null; paper: boolean; paperNote: string; signedAt: Date | string | null }

const pad = (n: number): string => String(n).padStart(2, '0');
function formatDate(value: Date | string | null): string {
    if (!value) return DOTS;
    const d = typeof value === 'string' ? new Date(value) : value;
    return Number.isNaN(d.getTime()) ? DOTS : `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** Synology NAS goes straight to IT: no approver block anywhere. Every other form has it, unless both signers were left out. */
export function needsApproverBlock(formType: EFormType, picked?: ApproverSnapshots): boolean {
    return formType !== EFormType.SYNOLOGY_NAS && (picked?.omitted?.length ?? 0) < 2;
}

function signerOf(request: EFormRequest, step: 'MANAGER' | 'GM', title: string, picked?: ApproverSnapshot | null, scanPage?: number): Signer {
    const signature = request.signatures?.find((s) => step === 'MANAGER' ? s.signerRole === 'MANAGER' || s.signerRole === 'MANAGER_1' : s.signerRole === 'GM');
    const gmPaper = step === 'GM' && Boolean(request.gmApprovedAt) && !signature;
    const image = signature?.signatureData?.startsWith('data:image') ? signature.signatureData : null;
    const signed = Boolean(signature) || gmPaper;
    return {
        title,
        name: picked?.name?.trim() || signature?.signerName || '',
        jobTitle: picked?.jobTitle?.trim() || signature?.signer?.jobTitle || '',
        signatureData: image,
        paper: (signed || scanPage !== undefined) && !image,
        paperNote: scanPage === undefined ? MANUAL_SIGNED : wetSignatureNote(scanPage),
        signedAt: signature?.signedAt ?? (gmPaper ? request.gmApprovedAt : null),
    };
}

function drawSigner(doc: PDFKit.PDFDocument, signer: Signer, left: number, y: number, inner: number, requestId: string): void {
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
    const date = signer.signatureData || signer.paper ? formatDate(signer.signedAt) : DOTS;
    const rows: Array<[string, string]> = [['Nama', signer.name || DOTS], ['Jabatan', signer.jobTitle || DOTS], ['Tanggal', date]];
    rows.forEach(([label, value], index) => {
        const rowY = lineY + 6 + index * 13;
        doc.font('Helvetica').fontSize(7.5).fillColor('#000000').text(`${label}`, left, rowY, { width: LABEL_X, lineBreak: false });
        doc.text(`: ${value}`, left + LABEL_X, rowY, { width: inner - LABEL_X, height: 10, ellipsis: true, lineBreak: false });
    });
}

/**
 * The one approver block of every F-ICT-04: two columns without an outer box (VPN: Atasan | GM; others: Atasan
 * langsung | Atasan tidak langsung), clean space above a dashed line for a wet signature, then Nama / Jabatan / Tanggal.
 * A signer left out gets no column; the other one then stands in the middle. Returns the y below the block.
 */
export function drawApproverBlock(
    doc: PDFKit.PDFDocument, request: EFormRequest, picked: ApproverSnapshots | undefined, x: number, y: number, width: number,
    scanPage?: number,
): number {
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

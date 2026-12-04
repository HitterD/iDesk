import { Logger } from '@nestjs/common';
import { approvalPdfSlots, NOT_REQUIRED_PDF } from '../request-flow/pdf/approval-pdf-slots';
import type { ApprovalRoute } from '../request-flow/domain/approval-route';
import type { EFormRequest } from './entities/eform-request.entity';

const logger = new Logger('EformFlowApprovalPdf');
const BOX_HEIGHT = 26;

export function drawFlowApprovals(doc: PDFKit.PDFDocument, request: EFormRequest, route: ApprovalRoute | null, x: number, y: number, width: number): number {
    const slots = approvalPdfSlots({ kind: 'EFORM', formType: request.formType }, route);
    const slotWidth = width / slots.length;
    slots.forEach(({ role, label, required }, index) => {
        const left = x + slotWidth * index + 4;
        const inner = slotWidth - 8;
        const centered = { width: inner, align: 'center' as const };
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#000000').text(label, left, y, centered);
        if (!required) {
            doc.font('Helvetica').text(NOT_REQUIRED_PDF, left, y + 20, centered);
            return;
        }
        doc.rect(left, y + 11, inner, BOX_HEIGHT).lineWidth(0.5).stroke('#64748B');
        const signature = request.signatures?.find((s) => s.signerRole === role || role === 'MANAGER' && s.signerRole === 'MANAGER_1');
        if (signature?.signatureData?.startsWith('data:image')) {
            try {
                const png = Buffer.from(signature.signatureData.replace(/^data:image\/\w+;base64,/, ''), 'base64');
                doc.image(png, left + (inner - 65) / 2, y + 12, { fit: [65, BOX_HEIGHT - 2] });
            } catch (err) {
                logger.warn(`Tanda tangan PDF E-Form ${request.id} tidak dapat dirender: ${(err as Error).message}`);
            }
        } else {
            const paper = signature?.how === 'paper' || role === 'GM' && request.gmApprovedAt;
            doc.font('Helvetica-Oblique').fontSize(7).text(paper ? 'Ditandatangani manual' : 'Belum', left, y + 20, centered);
        }
        const signer = signature?.signer;
        doc.font('Helvetica').fontSize(7).text(signature?.signerName ?? '', left, y + 39, centered);
        if (signer?.jobTitle) doc.text(signer.jobTitle, left, y + 48, { ...centered, height: 9, ellipsis: true });
    });
    return y + 43;
}

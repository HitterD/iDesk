import * as PDFDocument from 'pdfkit';

/** Shared geometry for VPN_2027 3-column approver block (aligned with mockup `pdf/long.pdf`). */
export const VPN_2027_COL_W = 525 / 3; // 175 pt
export const VPN_2027_PAD_X = 10;
export const VPN_2027_LABEL_X = 38;
export const VPN_2027_COLON_W = 6;
export const VPN_2027_VALUE_W = VPN_2027_COL_W - VPN_2027_PAD_X * 2 - VPN_2027_LABEL_X; // 117 pt
export const VPN_2027_TEXT_W = VPN_2027_VALUE_W - VPN_2027_COLON_W; // 111 pt

export const APPROVER_FONT_MAX = 7.5;
export const APPROVER_FONT_MIN = 6;
export const APPROVER_FONT_STEP = 0.5;
export const APPROVER_MAX_LINES = 2;

export interface ApproverTextFit {
    fits: boolean;
    fontSize: number;
    lines: string[];
}

let cachedMeasurer: PDFKit.PDFDocument | null = null;
function measurer(): PDFKit.PDFDocument {
    if (!cachedMeasurer) cachedMeasurer = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false });
    return cachedMeasurer;
}

function wrapAtSize(doc: PDFKit.PDFDocument, text: string, fontSize: number, maxWidth: number): { lines: string[]; overflowed: boolean } {
    doc.font('Helvetica').fontSize(fontSize);
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (!cleaned) return { lines: [''], overflowed: false };
    const words = cleaned.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
        if (doc.widthOfString(word) > maxWidth) {
            return { lines: current ? [...lines, current, word] : [...lines, word], overflowed: true };
        }
        const candidate = current ? `${current} ${word}` : word;
        if (doc.widthOfString(candidate) <= maxWidth) {
            current = candidate;
        } else {
            lines.push(current);
            current = word;
        }
    }
    if (current) lines.push(current);
    return { lines, overflowed: lines.length > APPROVER_MAX_LINES };
}

/**
 * Measures `text` with PDFKit Helvetica metrics from 7.5 pt down to 6 pt (step 0.5 pt), up to 2 lines.
 * Used identically by server validators and the PDF renderer so long values are never silently truncated.
 */
export function fitApproverText(
    text: string,
    maxWidth = VPN_2027_TEXT_W,
    doc: PDFKit.PDFDocument = measurer(),
): ApproverTextFit {
    for (let size = APPROVER_FONT_MAX; size >= APPROVER_FONT_MIN - 1e-6; size -= APPROVER_FONT_STEP) {
        const { lines, overflowed } = wrapAtSize(doc, text, size, maxWidth);
        if (!overflowed) return { fits: true, fontSize: size, lines };
    }
    const last = wrapAtSize(doc, text, APPROVER_FONT_MIN, maxWidth);
    return { fits: false, fontSize: APPROVER_FONT_MIN, lines: last.lines };
}

/** Returns a clear Indonesian error message when name or job title cannot fit at 6 pt x 2 lines; null when valid. */
export function validateVpn2027ApproverText(
    label: string,
    name?: string | null,
    jobTitle?: string | null,
): string | null {
    if (name?.trim() && !fitApproverText(name).fits) {
        return `${label}: nama terlalu panjang untuk dicetak di kolom PDF (maks. 2 baris pada 6 pt). Mohon singkat atau koreksi sebelum mengirim.`;
    }
    if (jobTitle?.trim() && !fitApproverText(jobTitle).fits) {
        return `${label}: jabatan terlalu panjang untuk dicetak di kolom PDF (maks. 2 baris pada 6 pt). Mohon singkat atau koreksi sebelum mengirim.`;
    }
    return null;
}

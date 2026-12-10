const PREFIX = 'F-ICT-04';
const MAX_SEGMENT = 40;
const DRAFT = 'DRAFT';

export interface EformFileNameParts {
    formType: string;
    /** Document number or ticket number; `DRAFT` when none exists yet. */
    number?: string | null;
    requesterName?: string | null;
    version?: number | null;
    signed?: boolean;
}

/** ASCII-only, `-` separated, no illegal characters, bounded length. */
function clean(value: string | null | undefined, fallback: string): string {
    const text = (value ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, MAX_SEGMENT)
        .replace(/-$/, '');
    return text || fallback;
}

/** `F-ICT-04_<JENIS>_<NOMOR>_<PEMOHON>_v<N>[_TTD].pdf`; the one name every download of an e-form document uses. */
export function eformDocumentFileName(parts: EformFileNameParts): string {
    const version = Number.isInteger(parts.version) && (parts.version as number) > 0 ? parts.version : 1;
    const segments = [
        PREFIX, clean(parts.formType, 'EFORM'), clean(parts.number, DRAFT), clean(parts.requesterName, 'PEMOHON'), `v${version}`,
    ];
    if (parts.signed) segments.push('TTD');
    return `${segments.join('_')}.pdf`;
}

/** Content-Disposition value with an ASCII fallback and the RFC 5987 form. */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
    return `${kind}; filename="${fileName.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

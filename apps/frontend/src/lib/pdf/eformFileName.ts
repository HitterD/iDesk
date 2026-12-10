const MAX_SEGMENT = 40;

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

export interface EformFileNameParts { formType: string; number?: string | null; requesterName?: string | null; version?: number | null; signed?: boolean }

/** Mirrors the backend: `F-ICT-04_<JENIS>_<NOMOR>_<PEMOHON>_v<N>[_TTD].pdf`; used when the server sent no name. */
export function eformFileName(parts: EformFileNameParts): string {
    const version = Number.isInteger(parts.version) && (parts.version as number) > 0 ? parts.version : 1;
    const segments = ['F-ICT-04', clean(parts.formType, 'EFORM'), clean(parts.number, 'DRAFT'), clean(parts.requesterName, 'PEMOHON'), `v${version}`];
    if (parts.signed) segments.push('TTD');
    return `${segments.join('_')}.pdf`;
}

import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/useDebounce';
import api from '@/lib/api';
import type { EformSignerMode, EformSignerPolicy } from '@/types/admin.types';

/** Who has to sign this person's own e-forms (backend `users/eform-signer-mode.ts`). */
export const EFORM_SIGNER_MODES: ReadonlyArray<{ value: EformSignerMode; label: string }> = [
    { value: 'AUTO', label: 'Otomatis' },
    { value: 'STANDARD', label: 'Atasan dan GM wajib' },
    { value: 'GM_ONLY', label: 'Cukup GM' },
    { value: 'OPTIONAL', label: 'Opsional' },
];

const TITLE_PAUSE_MS = 300;
const PREVIEW_STALE_MS = 5 * 60 * 1000;

interface SignerPreview {
    policy: EformSignerPolicy;
    unknownFields?: string[];
}

interface SignerInput {
    mode: EformSignerMode;
    jobTitle: string;
    hasNik: boolean;
}

/** What applies to the account right now, so the admin does not have to guess what "Otomatis" comes down to. */
function signerResult(mode: EformSignerMode, auto: EformSignerPolicy | undefined, hasNik: boolean, unknownFields: string[] = []): { result: string; why: string } {
    if (mode === 'STANDARD') return { result: 'Atasan dan GM wajib', why: 'Berlaku untuk semua E-Form selain Synology NAS.' };
    if (mode === 'GM_ONLY') return { result: 'Form VPN: GM wajib, atasan opsional', why: 'E-Form lain tetap wajib atasan dan GM.' };
    if (mode === 'OPTIONAL') return { result: 'Atasan dan GM opsional', why: 'Berlaku untuk semua E-Form selain Synology NAS.' };
    if (!auto) return { result: 'Otomatis', why: 'Mengikuti jabatan.' };
    if (auto === 'OPTIONAL') return { result: 'Otomatis: Atasan dan GM opsional', why: 'Jabatan dikenali sebagai GM ke atas.' };
    if (auto === 'GM_ONLY') return { result: 'Otomatis: form VPN wajib GM, atasan opsional', why: 'Jabatan dikenali sebagai Manager. E-Form lain tetap wajib atasan dan GM.' };
    if (hasNik && unknownFields.length > 0) {
        return { result: 'Otomatis: Atasan dan GM wajib', why: `Jabatan menyebut GM atau Direktur, tetapi "${unknownFields.join(' ')}" tidak dikenal sebagai bidang. Kalau memang GM ke atas, pilih "Opsional".` };
    }
    return { result: 'Otomatis: Atasan dan GM wajib', why: hasNik ? 'Jabatan tidak dikenali sebagai Manager atau GM ke atas.' : 'Tanpa NIK, jabatan tidak dipakai karena bisa diubah sendiri oleh user.' };
}

/** The server knows which titles count, also for a title that is being typed and not saved yet. */
export function useEformSigners({ mode, jobTitle, hasNik }: SignerInput): { result: string; why: string } {
    const title = useDebounce(jobTitle.trim(), TITLE_PAUSE_MS);
    const { data } = useQuery<SignerPreview>({
        queryKey: ['eform-signer-preview', title, hasNik],
        queryFn: async () => (await api.get('/request-flow/eform/signer-policy/preview', { params: { jobTitle: title, hasNik } })).data,
        enabled: mode === 'AUTO',
        staleTime: PREVIEW_STALE_MS,
    });
    return signerResult(mode, data?.policy, hasNik, data?.unknownFields);
}

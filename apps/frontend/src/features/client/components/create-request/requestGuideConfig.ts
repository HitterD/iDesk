import { CalendarDays, CircleCheck, Download, FileSignature, Package, PenLine, ShieldCheck, Truck, Upload, type LucideIcon } from 'lucide-react';
import { MAX12_KINDS, PERMANENT_KINDS, VPN_2027_RULE_VERSION, periodPresets, requiredSigners, type EformKind, type RequiredSigners, type SignerPolicy, type SignerRuleVersion } from './eformRules';
import { SIGNED_FORM_MAX_BYTES, SIGNED_FORM_MAX_FILES } from './EformSignedUploadBox';

export type GuideKind = EformKind | 'HARDWARE';

export interface GuideStep { icon: LucideIcon; label: string; who: string }
export interface GuideMethod { title: string; body: string }
export interface RequestGuide { label: string; steps: GuideStep[]; methods?: GuideMethod[]; terms: string[]; summary: string }

const MB = SIGNED_FORM_MAX_BYTES / (1024 * 1024);
const SIG_VPN = 'pemohon, atasan & GM';
const SIG_OTHER = 'pemohon, atasan langsung & atasan tidak langsung';
const SUMMARY_SIG_VPN = 'atasan & GM';
const SUMMARY_SIG_OTHER = 'atasan langsung & tidak langsung';
const TERM_MAX12 = 'Maksimal 12 bulan. Bisa diperpanjang nanti.';
const TERM_PERMANENT = 'Boleh permanen.';
const TERM_USE = 'Akses hanya untuk keperluan kerja, tidak boleh dipindahtangankan, dan aktivitasnya dapat diaudit.';

/** Always lead with digital signing (no print), followed by wet-ink print & scan (section 9). */
export const SIGNING_METHODS_VPN_2027: GuideMethod[] = [
    {
        title: 'TTD digital, tanpa cetak',
        body: 'Unduh PDF. Tanda tangani di HP atau laptop, teruskan ke Kadep atau Kadiv dan GM. Unggah PDF yang sudah ditandatangani.',
    },
    {
        title: 'Cetak dan TTD basah',
        body: 'Cetak form. Tanda tangani, teruskan ke Kadep atau Kadiv dan GM. Unggah foto atau hasil pindai form lengkap.',
    },
];

export const SIGNING_METHODS_VPN_LEGACY: GuideMethod[] = [
    {
        title: 'TTD digital, tanpa cetak',
        body: 'Unduh PDF. Tanda tangani di HP atau laptop, teruskan ke Atasan dan GM. Unggah PDF yang sudah ditandatangani.',
    },
    {
        title: 'Cetak dan TTD basah',
        body: 'Cetak form. Tanda tangani, teruskan ke Atasan dan GM. Unggah foto atau hasil pindai form lengkap.',
    },
];

export const SIGNING_METHODS_VPN_GM_ONLY: GuideMethod[] = [
    {
        title: 'TTD digital, tanpa cetak',
        body: 'Unduh PDF. Tanda tangani di HP atau laptop, teruskan ke GM. Unggah PDF yang sudah ditandatangani.',
    },
    {
        title: 'Cetak dan TTD basah',
        body: 'Cetak form. Tanda tangani, teruskan ke GM. Unggah foto atau hasil pindai form lengkap.',
    },
];

export const SIGNING_METHODS_VPN_OPTIONAL: GuideMethod[] = [
    {
        title: 'TTD digital, tanpa cetak',
        body: 'Tidak wajib untuk langsung ke ICT. Bila ingin menandatangani sendiri atau memilih penandatangan, unduh PDF lalu unggah hasilnya.',
    },
    {
        title: 'Cetak dan TTD basah',
        body: 'Tidak wajib untuk langsung ke ICT. Bila diperlukan, cetak, tanda tangani, lalu unggah foto atau hasil pindai form.',
    },
];

export const SIGNING_METHODS_OTHER: GuideMethod[] = [
    {
        title: 'TTD digital, tanpa cetak',
        body: 'Unduh PDF. Tanda tangani di HP atau laptop, teruskan ke penandatangan. Unggah PDF yang sudah ditandatangani.',
    },
    {
        title: 'Cetak dan TTD basah',
        body: 'Cetak form. Tanda tangani bersama penandatangan. Unggah foto atau hasil pindai form lengkap.',
    },
];

/** Returns digital-first signing instructions matching the request rule version and required signers. */
export function signingMethodsFor(
    formType?: string | null,
    ruleVersion?: SignerRuleVersion | null,
    required?: RequiredSigners | null,
): GuideMethod[] {
    if (formType === 'VPN') {
        if (ruleVersion === VPN_2027_RULE_VERSION) {
            if (required && !required.oneOfManagerOrKadiv && !required.gm) return SIGNING_METHODS_VPN_OPTIONAL;
            if (required && !required.oneOfManagerOrKadiv && required.gm) return SIGNING_METHODS_VPN_GM_ONLY;
            return SIGNING_METHODS_VPN_2027;
        }
        return SIGNING_METHODS_VPN_LEGACY;
    }
    return SIGNING_METHODS_OTHER;
}

const duration = (kind: EformKind): string => (PERMANENT_KINDS.includes(kind) ? TERM_PERMANENT : TERM_MAX12);

const flashdiskShort = (): string => {
    const labels = periodPresets('FLASHDISK').filter(([, code]) => code === 'd1' || code === 'd7').map(([label]) => label);
    return `Flashdisk boleh singkat: ${labels.join(' atau ')}.`;
};

function paperGuide(kind: EformKind, label: string, sig: string, summarySig: string, extra: string[] = []): RequestGuide {
    return {
        label,
        steps: [
            { icon: PenLine, label: 'Isi form', who: 'Pemohon' },
            { icon: Download, label: 'Unduh PDF atau cetak', who: 'Pemohon' },
            { icon: FileSignature, label: `TTD ${sig}`, who: 'Digital atau kertas' },
            { icon: Upload, label: 'Upload form ber-TTD', who: 'Pemohon, boleh menyusul' },
            { icon: ShieldCheck, label: 'Akses diberikan', who: 'Tim IT' },
        ],
        methods: signingMethodsFor(kind, null),
        terms: [
            duration(kind),
            `Form ber-TTD: PDF, JPG atau PNG · maksimal ${SIGNED_FORM_MAX_FILES} file, masing-masing ${MB} MB.`,
            'Isian berubah setelah upload? Form harus ditandatangani dan diupload ulang.',
            TERM_USE,
            ...extra,
        ],
        summary: `5 langkah · TTD ${summarySig} (digital atau kertas) · upload boleh menyusul`,
    };
}

export const REQUEST_GUIDES: Record<GuideKind, RequestGuide> = {
    VPN: paperGuide('VPN', 'VPN', SIG_VPN, SUMMARY_SIG_VPN, MAX12_KINDS.includes('VPN') ? ['VPN tidak bisa permanen.'] : []),
    WEBSITE: paperGuide('WEBSITE', 'Website', SIG_OTHER, SUMMARY_SIG_OTHER),
    NETWORK: paperGuide('NETWORK', 'Network', SIG_OTHER, SUMMARY_SIG_OTHER),
    FLASHDISK: paperGuide('FLASHDISK', 'Flashdisk', SIG_OTHER, SUMMARY_SIG_OTHER, [flashdiskShort()]),
    EMAIL: paperGuide('EMAIL', 'Email', SIG_OTHER, SUMMARY_SIG_OTHER),
    SYNOLOGY_NAS: {
        label: 'Synology NAS',
        steps: [
            { icon: PenLine, label: 'Isi form & folder', who: 'Pemohon' },
            { icon: FileSignature, label: 'TTD pemohon di aplikasi', who: 'Tanpa form kertas' },
            { icon: ShieldCheck, label: 'ICT memberi akses folder', who: 'Tim IT' },
            { icon: CircleCheck, label: 'Konfirmasi pemohon', who: 'Pemohon' },
        ],
        terms: [
            duration('SYNOLOGY_NAS'),
            'Langsung ke ICT: tidak perlu cetak, tanda tangan atasan, atau upload form.',
            'Tambahkan minimal satu folder atau screenshot.',
            TERM_USE,
        ],
        summary: '4 langkah · langsung ke ICT, tanpa form kertas',
    },
    HARDWARE: {
        label: 'Hardware',
        steps: [
            { icon: Package, label: 'Pilih barang & kirim', who: 'Pemohon' },
            { icon: ShieldCheck, label: 'Review ICT', who: 'Tim IT memilih rute' },
            { icon: FileSignature, label: 'Persetujuan atasan / GM', who: 'Sesuai rute' },
            { icon: Truck, label: 'Pengadaan atau Stok IT', who: 'Barang tiba di IT' },
            { icon: CalendarDays, label: 'Jadwal pasang / serah langsung', who: 'Serah langsung khusus Stok IT' },
            { icon: CircleCheck, label: 'Konfirmasi pemohon', who: 'Pemohon' },
        ],
        terms: [
            'Tanda tangan atasan hanya diminta bila IT memerlukannya.',
            'Barang dari Stok IT tidak perlu pengadaan; barang kecil bisa langsung diserahkan tanpa jadwal.',
            'Bila perlu dipasang, IT mengusulkan 1–3 jadwal. Pemohon wajib memilih salah satu.',
            'Bila jadwal tidak dipilih, ICT tetap bisa menyelesaikan pemasangan dengan keterangan, lalu meminta konfirmasi pemohon.',
            'Setelah selesai, pemohon diminta konfirmasi bahwa perangkat sudah berfungsi.',
        ],
        summary: '6 langkah · persetujuan sesuai rute · pemohon wajib pilih jadwal',
    },
};

const STANDARD_VPN_TTD = `TTD ${SIG_VPN}`;

/** The same guide with the signers this requester has to name (see `SignerPolicy`). */
export function guideFor(
    kind: GuideKind,
    policy: SignerPolicy = 'STANDARD',
    ruleVersion?: SignerRuleVersion | null,
    vpnRequiredOverride?: RequiredSigners | null,
): RequestGuide {
    const guide = REQUEST_GUIDES[kind];
    if (kind === 'HARDWARE' || kind === 'SYNOLOGY_NAS') return guide;
    const isVpn2027 = kind === 'VPN' && ruleVersion === VPN_2027_RULE_VERSION;
    const required = requiredSigners(policy, kind, ruleVersion, vpnRequiredOverride);

    if (isVpn2027) {
        const methods = signingMethodsFor('VPN', VPN_2027_RULE_VERSION, required);
        if (required.oneOfManagerOrKadiv && required.gm) {
            return {
                ...guide,
                methods,
                steps: guide.steps.map((step) => (step.label === STANDARD_VPN_TTD
                    ? { ...step, label: 'Tanda tangan', who: 'Pemohon, Kadep atau Kadiv, dan GM' }
                    : step)),
                summary: '5 langkah · TTD Kadep/Kadiv & GM (digital atau kertas) · upload boleh menyusul',
            };
        }
        if (required.gm) {
            return {
                ...guide,
                methods,
                steps: guide.steps.map((step) => (step.label === STANDARD_VPN_TTD
                    ? { ...step, label: 'TTD pemohon & GM', who: 'Kadep dan Kadiv tidak wajib' }
                    : step)),
                summary: '5 langkah · TTD GM (digital atau kertas) · upload boleh menyusul',
            };
        }
        return {
            ...guide,
            methods,
            steps: [
                { icon: PenLine, label: 'Isi form', who: 'Pemohon' },
                { icon: FileSignature, label: 'TTD tidak wajib', who: 'Bila memilih penandatangan: unduh/cetak, TTD, upload' },
                { icon: ShieldCheck, label: 'Akses diberikan', who: 'Tim IT' },
            ],
            terms: ['Tanpa penandatangan, permintaan langsung ke ICT.', ...guide.terms.filter((term) => !term.startsWith('Isian berubah'))],
            summary: '3 langkah · TTD tidak wajib',
        };
    }

    if (required.manager && required.gm) return guide;
    if (required.gm) {
        return {
            ...guide,
            steps: guide.steps.map((step) => (step.label === STANDARD_VPN_TTD ? { ...step, label: 'TTD pemohon & GM', who: 'Digital atau kertas, atasan tidak wajib' } : step)),
            summary: guide.summary.replace(SUMMARY_SIG_VPN, 'GM'),
        };
    }
    return {
        ...guide,
        steps: [
            { icon: PenLine, label: 'Isi form', who: 'Pemohon' },
            { icon: FileSignature, label: 'TTD tidak wajib', who: 'Bila memilih penandatangan: unduh/cetak, TTD, upload' },
            { icon: ShieldCheck, label: 'Akses diberikan', who: 'Tim IT' },
        ],
        terms: ['Tanpa penandatangan, permintaan langsung ke ICT.', ...guide.terms.filter((term) => !term.startsWith('Isian berubah'))],
        summary: '3 langkah · TTD tidak wajib',
    };
}

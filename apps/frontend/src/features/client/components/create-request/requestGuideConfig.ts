import { CalendarDays, CircleCheck, Download, FileSignature, Package, PenLine, ShieldCheck, Truck, Upload, type LucideIcon } from 'lucide-react';
import { MAX12_KINDS, PERMANENT_KINDS, periodPresets, type EformKind } from './eformRules';
import { SIGNED_FORM_MAX_BYTES, SIGNED_FORM_MAX_FILES } from './EformSignedUploadBox';

export type GuideKind = EformKind | 'HARDWARE';

export interface GuideStep { icon: LucideIcon; label: string; who: string }
export interface RequestGuide { label: string; steps: GuideStep[]; terms: string[]; summary: string }

const MB = SIGNED_FORM_MAX_BYTES / (1024 * 1024);
const SIG_VPN = 'pemohon, atasan & GM';
const SIG_OTHER = 'pemohon, atasan langsung & atasan tidak langsung';
const SUMMARY_SIG_VPN = 'atasan & GM';
const SUMMARY_SIG_OTHER = 'atasan langsung & tidak langsung';
const TERM_MAX12 = 'Maksimal 12 bulan. Bisa diperpanjang nanti.';
const TERM_PERMANENT = 'Boleh permanen.';
const TERM_USE = 'Akses hanya untuk keperluan kerja, tidak boleh dipindahtangankan, dan aktivitasnya dapat diaudit.';

/** Duration rule from the same lists the form validates with. */
const duration = (kind: EformKind): string => (PERMANENT_KINDS.includes(kind) ? TERM_PERMANENT : TERM_MAX12);

/** Flashdisk short-period presets, read from the period picker's own presets. */
const flashdiskShort = (): string => {
    const labels = periodPresets('FLASHDISK').filter(([, code]) => code === 'd1' || code === 'd7').map(([label]) => label);
    return `Flashdisk boleh singkat: ${labels.join(' atau ')}.`;
};

function paperGuide(kind: EformKind, label: string, sig: string, summarySig: string, extra: string[] = []): RequestGuide {
    return {
        label,
        steps: [
            { icon: PenLine, label: 'Isi form', who: 'Pemohon' },
            { icon: Download, label: 'Unduh PDF terisi', who: 'Pemohon' },
            { icon: FileSignature, label: `TTD ${sig}`, who: 'Di form kertas' },
            { icon: Upload, label: 'Upload form ber-TTD', who: 'Pemohon, boleh menyusul' },
            { icon: ShieldCheck, label: 'Konfirmasi ICT & akses diberikan', who: 'Tim IT' },
            { icon: CircleCheck, label: 'Konfirmasi pemohon', who: 'Pemohon' },
        ],
        terms: [
            duration(kind),
            `Form ber-TTD: PDF, JPG atau PNG · maksimal ${SIGNED_FORM_MAX_FILES} file, masing-masing ${MB} MB.`,
            'Upload boleh menyusul: kirim permintaan sekarang, unggah belakangan di halaman tiket atau E-Form saya. IT baru memproses setelah form diunggah.',
            'Jika bukti form ber-TTD tidak diunggah, ICT dapat menutup permintaan secara administratif tanpa pemberian akses, kredensial, atau konfirmasi pemohon.',
            `Pastikan tanda tangan ${sig} dan tanggalnya terbaca; form yang tidak jelas akan diminta revisi.`,
            TERM_USE,
            ...extra,
        ],
        summary: `6 langkah · TTD ${summarySig} di kertas · upload boleh menyusul`,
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

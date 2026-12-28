import type { TicketPillTone } from '@/components/ui/ticket-pill';
import { closureLabel, type SignedUploadFileMeta, type SignedUploadVersion } from '../request-flow/flowTypes';
import type { TicketEFormRequest } from './eformFlow';

export const EFORM_STAGES = ['Pengajuan', 'Form ber-TTD', 'Pemberian akses', 'Selesai'] as const;

export interface CardBadge { text: string; tone: TicketPillTone; step: number }

/** The steps of a request on which nobody had to sign. */
export const EFORM_STAGES_UNSIGNED = ['Pengajuan', 'Pemberian akses', 'Selesai'] as const;

/** The card's status pill and the stepper position (-1 when the request stopped). `unsigned`: nobody had to sign. */
export function cardBadge(req: TicketEFormRequest, uploads: SignedUploadVersion[], isRequester: boolean, issueReported = false, unsigned = false): CardBadge {
    if (unsigned && req.status === 'PENDING_ICT') return issueReported ? { text: 'Akses belum berfungsi', tone: 'red', step: 1 } : { text: isRequester ? 'Menunggu ICT' : 'Menunggu pemberian akses', tone: 'amber', step: 1 };
    if (unsigned && req.status === 'CONFIRMED') return { text: 'Akses aktif', tone: 'green', step: 2 };
    if (req.status === 'CONFIRMED') return { text: 'Akses aktif', tone: 'green', step: 3 };
    if (req.status === 'AWAITING_CONFIRMATION') return { text: 'Menunggu konfirmasi pemohon', tone: 'amber', step: 3 };
    if (req.status === 'CANCELLED') return { text: req.administrativeClosureReason?.trim() ? closureLabel(req) : 'Dibatalkan', tone: 'neutral', step: -1 };
    if (req.status === 'REJECTED') return { text: 'Ditolak', tone: 'red', step: -1 };
    if (uploads[0]?.status === 'REVISION_REQUESTED') return { text: 'Revisi diminta', tone: 'red', step: 1 };
    if (uploads[0]?.status === 'STALE') return { text: 'Upload ulang form ber-TTD', tone: 'amber', step: 1 };
    if (req.status === 'PENDING_ICT' && issueReported) return { text: 'Akses belum berfungsi', tone: 'red', step: 2 };
    if (req.status === 'PENDING_ICT') return { text: isRequester ? 'Form diterima, menunggu ICT' : 'Menunggu pemberian akses', tone: 'amber', step: 2 };
    return { text: 'Menunggu form ber-TTD', tone: 'amber', step: 1 };
}

/** How one signed version reads, in the shared pill tones: the latest pending one waits for ICT, a replaced one is history. */
export function versionState(up: SignedUploadVersion, isLatest: boolean): { label: string; tone: TicketPillTone } {
    if (up.status === 'VALIDATED') return { label: 'Tervalidasi', tone: 'green' };
    if (up.status === 'REVISION_REQUESTED') return { label: 'Diminta revisi', tone: 'red' };
    if (up.status === 'STALE') return { label: 'Tidak berlaku', tone: 'amber' };
    if (up.status === 'DISCARDED') return { label: 'Dibuang', tone: 'neutral' };
    if (up.status === 'SUPERSEDED' || !isLatest) return { label: 'Digantikan', tone: 'neutral' };
    return { label: 'Menunggu pemeriksaan', tone: 'amber' };
}

export const fmtSize = (bytes: number): string =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export const fmtShort = (iso: string): string =>
    new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** The first file of a version whose number iDesk rewrote, if any. */
export const renumberedFile = (up: SignedUploadVersion | null): SignedUploadFileMeta | null =>
    up?.files.find((f) => Boolean(f.numberUpdate && f.original)) ?? null;

/** The uploaded file behind a rewritten one, as a file the download helper can fetch. */
export function originalOf(file: SignedUploadFileMeta): SignedUploadFileMeta | null {
    if (!file.original) return null;
    const dot = file.fileName.lastIndexOf('.');
    const fileName = dot > 0 ? `${file.fileName.slice(0, dot)} (asli)${file.fileName.slice(dot)}` : `${file.fileName} (asli)`;
    return { id: file.original.id, fileName, mimeType: file.mimeType, sizeBytes: file.original.sizeBytes };
}

export interface RenumberOutcome { signedFormStale?: boolean; signedForm?: { version: number; updated: number; skipped: number } | null }

/** The toast after IT changed the number: whether the signed form followed, and what still needs a new signature. */
export function renumberToast(result: RenumberOutcome | undefined): { kind: 'success' | 'warning'; text: string } {
    const form = result?.signedForm;
    if (form && form.updated > 0) {
        const rest = form.skipped > 0 ? ` ${form.skipped} file foto atau scan tetap memakai nomor lama.` : '';
        return { kind: 'success', text: `Nomor diubah dan ditulis ke form ber-TTD v${form.version}.${rest}` };
    }
    if (result?.signedFormStale) {
        return {
            kind: 'warning',
            text: 'Nomor diubah. Form ber-TTD terbaru berupa foto atau scan, jadi nomornya tidak bisa diganti otomatis. Minta pemohon menandatangani ulang.',
        };
    }
    return { kind: 'success', text: 'Nomor dokumen diubah' };
}

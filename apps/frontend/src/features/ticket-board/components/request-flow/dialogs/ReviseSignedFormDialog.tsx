import { useState } from 'react';
import { FlowDialog } from './FlowDialog';

const REASON_MIN = 5;

interface ReviseSignedFormDialogProps {
    open: boolean;
    onClose: () => void;
    onSubmit: (reason: string) => Promise<unknown>;
}

/** ICT requests a re-upload of a wet-signed form with a mandatory reason shown to the requester. */
export function ReviseSignedFormDialog({ open, onClose, onSubmit }: ReviseSignedFormDialogProps) {
    const [reason, setReason] = useState('');

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title="Minta revisi form"
            intro="Pemohon mendapat alasan ini dan tombol Upload ulang."
            submitLabel="Kirim permintaan revisi"
            canSubmit={reason.trim().length >= REASON_MIN}
            onSubmit={() => onSubmit(reason.trim())}
        >
            <label className="req-dialog__field">
                <span>Alasan revisi (minimal {REASON_MIN} karakter) *</span>
                <textarea
                    aria-label="Alasan revisi"
                    placeholder="Misal: TTD atasan langsung belum ada dan tanggal tidak terbaca."
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                />
            </label>
            <p className="req-dialog__hint">Versi lama form tetap tersimpan di riwayat.</p>
        </FlowDialog>
    );
}

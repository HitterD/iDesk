import { useRef, useState } from 'react';
import { ImagePlus, PenLine, RefreshCw, Trash2 } from 'lucide-react';
import { SignaturePad } from '@/components/ui/SignaturePad';
import { cleanupSignatureDataUrl, validateSignatureFile } from '@/lib/signatureCleanup';
import type { EformForm } from './eformRules';

interface EformApplicantSigCardProps {
    signerName: string;
    noSigners: boolean;
    hasSavedSignature: boolean;
    savedPreviewUrl: string | null;
    signature: string | null;
    useSavedSignature: boolean;
    /** When filing on behalf of another user, creator signature controls are hidden so creator signature never attaches. */
    disabledForDelegation?: boolean;
    onChange: (change: Partial<Pick<EformForm, 'signature' | 'signatureSourceOpt' | 'useSavedSignatureOpt'>>) => void;
}

/**
 * Optional applicant signature card on the E-Form creation page.
 * Owner refinement #1: "Unggah gambar TTD" sits directly under the title (no digital/print explanation in between).
 */
export function EformApplicantSigCard({
    signerName,
    noSigners,
    hasSavedSignature,
    savedPreviewUrl,
    signature,
    useSavedSignature,
    disabledForDelegation = false,
    onChange,
}: EformApplicantSigCardProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [drawing, setDrawing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    if (disabledForDelegation) {
        return (
            <div className="opt-sig ef-sig-disabled" role="note">
                <div className="opt-sig__head">
                    <b>TTD pemohon di form</b>
                    <span className="opt-tag">Tidak ditempel</span>
                </div>
                <small>
                    TTD pemohon tidak ditempel saat membuat E-Form untuk user lain. Pemohon akan menandatangani form ber-TTD sebelum diunggah.
                </small>
            </div>
        );
    }

    const activePreview = useSavedSignature ? savedPreviewUrl : signature;

    const handleFile = async (file: File | undefined) => {
        if (!file) return;
        setError('');
        setBusy(true);
        try {
            const raw = await validateSignatureFile(file);
            const cleaned = await cleanupSignatureDataUrl(raw, file.size);
            setDrawing(false);
            onChange({ signature: cleaned.cleanedDataUrl, signatureSourceOpt: 'upload', useSavedSignatureOpt: false });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memproses gambar tanda tangan.');
        } finally {
            setBusy(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleClear = () => {
        setError('');
        setDrawing(false);
        onChange({ signature: null, signatureSourceOpt: undefined, useSavedSignatureOpt: false });
    };

    return (
        <div className="opt-sig">
            <div className="opt-sig__head">
                <b>TTD pemohon di form</b>
                <span className="opt-tag">Tidak wajib</span>
            </div>

            {!activePreview && !drawing && (
                <div className="opt-sig__actions">
                    <button
                        type="button"
                        className="req-btn req-btn--primary req-btn--efb"
                        disabled={busy}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        <ImagePlus size={16} aria-hidden="true" />
                        {busy ? 'Memproses…' : 'Unggah gambar TTD'}
                    </button>
                    <button
                        type="button"
                        className="req-btn"
                        disabled={busy}
                        onClick={() => { setError(''); setDrawing(true); }}
                    >
                        <PenLine size={16} aria-hidden="true" />
                        Gambar TTD
                    </button>
                    {hasSavedSignature && (
                        <button
                            type="button"
                            className="req-btn req-btn--ghost"
                            onClick={() => {
                                setError('');
                                onChange({ useSavedSignatureOpt: true, signatureSourceOpt: 'saved', signature: null });
                            }}
                        >
                            Pakai TTD tersimpan
                        </button>
                    )}
                </div>
            )}

            <input
                ref={fileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                className="sr-only"
                aria-label="Pilih gambar tanda tangan pemohon"
                onChange={(e) => void handleFile(e.target.files?.[0])}
            />

            {!activePreview && !drawing && (
                <small>
                    PNG atau JPG, maks. 2 MB. Gunakan foto yang terang, lurus, tanpa bayangan, dan potong tepi kosong.
                    {noSigners ? ' Tidak wajib — tempelkan bila TTD Anda perlu tampil di dokumen.' : ''}
                </small>
            )}

            {drawing && (
                <div className="opt-sig__pad">
                    <SignaturePad
                        signerName={signerName}
                        onSave={(dataUrl) => {
                            setDrawing(false);
                            setError('');
                            onChange({ signature: dataUrl, signatureSourceOpt: 'draw', useSavedSignatureOpt: false });
                        }}
                        onClear={() => onChange({ signature: null, signatureSourceOpt: undefined })}
                    />
                    <button type="button" className="req-btn req-btn--sm" onClick={() => setDrawing(false)}>
                        Batal menggambar
                    </button>
                </div>
            )}

            {activePreview && !drawing && (
                <div className="opt-sig__preview-grid">
                    <div>
                        <span className="opt-sig__cap">Gambar TTD</span>
                        <div className="opt-sig__box">
                            <img src={activePreview} alt="Pratinjau TTD pemohon" className="opt-sig__preview" />
                        </div>
                        <div className="opt-sig__btns">
                            <button
                                type="button"
                                className="req-btn req-btn--sm"
                                disabled={busy}
                                onClick={() => fileInputRef.current?.click()}
                            >
                                <RefreshCw size={14} aria-hidden="true" />
                                Ganti
                            </button>
                            <button
                                type="button"
                                className="req-btn req-btn--sm req-btn--ghost"
                                onClick={handleClear}
                            >
                                <Trash2 size={14} aria-hidden="true" />
                                Hapus
                            </button>
                        </div>
                    </div>
                    <div>
                        <span className="opt-sig__cap">Letak di form</span>
                        <div className="opt-sig__spot" aria-label="Contoh letak tanda tangan di kolom pemohon">
                            <span>Tanda Tangan Pemohon</span>
                            <img src={activePreview} alt="Contoh letak TTD pemohon di form" />
                            <i aria-hidden="true" />
                        </div>
                    </div>
                </div>
            )}

            {error && (
                <p role="alert" className="req-dialog__error">
                    {error}
                </p>
            )}
        </div>
    );
}

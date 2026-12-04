import { useRef, useState } from 'react';
import { CloudUpload, FileText, Image as ImageIcon, Info, Upload, X } from 'lucide-react';

export const SIGNED_FORM_MAX_FILES = 3;
export const SIGNED_FORM_MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = ['.pdf', '.jpg', '.jpeg', '.png'];

export interface EformSignedUploadBoxProps {
    files: File[];
    onChange: (files: File[]) => void;
    showSkipNotice?: boolean;
    hint?: string;
    onValidationError?: (msg: string) => void;
}

const formatBytes = (size: number): string =>
    size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;

const fileExt = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.slice(dot).toLowerCase() : '';
};

/**
 * Shared dropzone + file list for attaching 1-3 wet-signed E-Form files (PDF/JPG/PNG <= 10 MB).
 * Used both in Create E-Form Step 7 and in the ticket/list Upload dialog.
 */
export function EformSignedUploadBox({
    files,
    onChange,
    showSkipNotice = true,
    hint,
    onValidationError,
}: EformSignedUploadBoxProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [dragOver, setDragOver] = useState(false);
    const [localError, setLocalError] = useState('');

    const reportError = (msg: string) => {
        setLocalError(msg);
        onValidationError?.(msg);
    };

    const addFiles = (incoming: FileList | File[]) => {
        setLocalError('');
        const next = [...files];
        for (const file of Array.from(incoming)) {
            const ext = fileExt(file.name);
            if (!ALLOWED_EXT.includes(ext)) {
                reportError(`Format "${file.name}" tidak didukung. Gunakan PDF, JPG, atau PNG.`);
                return;
            }
            if (file.size > SIGNED_FORM_MAX_BYTES) {
                reportError(`Ukuran "${file.name}" melebihi 10 MB.`);
                return;
            }
            if (next.length >= SIGNED_FORM_MAX_FILES) {
                reportError(`Maksimal ${SIGNED_FORM_MAX_FILES} file per unggahan.`);
                return;
            }
            if (!next.some((f) => f.name === file.name && f.size === file.size)) {
                next.push(file);
            }
        }
        onChange(next);
    };

    const removeAt = (idx: number) => {
        setLocalError('');
        onChange(files.filter((_, i) => i !== idx));
    };

    return (
        <div>
            <div
                className={`up-drop${dragOver ? ' is-drag' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
                }}
            >
                <span className="up-ic"><CloudUpload size={20} aria-hidden="true" /></span>
                <div>
                    <b>Seret form ber-TTD ke sini atau klik untuk memilih</b>
                    <small>{hint ?? 'PDF, JPG atau PNG · maksimal 3 file, masing-masing 10 MB'}</small>
                </div>
                <button
                    type="button"
                    className="req-btn"
                    onClick={() => inputRef.current?.click()}
                >
                    <Upload size={15} aria-hidden="true" /> Pilih file
                </button>
                <input
                    ref={inputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    multiple
                    aria-label="Pilih file form ber-TTD"
                    className="sr-only"
                    onChange={(e) => {
                        if (e.target.files?.length) addFiles(e.target.files);
                        e.target.value = '';
                    }}
                />
            </div>

            {localError && <p role="alert" className="req-dialog__error" style={{ marginTop: 8 }}>{localError}</p>}

            {files.length > 0 && (
                <ul className="up-list">
                    {files.map((file, idx) => {
                        const isPdf = fileExt(file.name) === '.pdf';
                        return (
                            <li key={`${file.name}-${idx}`}>
                                <span className="up-fi">
                                    {isPdf ? <FileText size={15} aria-hidden="true" /> : <ImageIcon size={15} aria-hidden="true" />}
                                </span>
                                <div>
                                    <b>{file.name}</b>
                                    <small>{formatBytes(file.size)}</small>
                                </div>
                                <button
                                    type="button"
                                    className="req-btn req-btn--ghost"
                                    aria-label={`Hapus ${file.name}`}
                                    onClick={() => removeAt(idx)}
                                >
                                    <X size={15} aria-hidden="true" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}

            {showSkipNotice && (
                <div className="up-skip">
                    <Info size={16} aria-hidden="true" />
                    <div>
                        <b>Belum punya form yang sudah ditandatangani? Tidak apa-apa.</b>
                        <span>
                            Anda bisa <b>mengirim permintaan sekarang</b> dan mengunggahnya belakangan di halaman tiket atau di{' '}
                            <b>E-Form saya</b>. Permintaan baru diproses IT setelah form ber-TTD diunggah.
                        </span>
                    </div>
                </div>
            )}
        </div>
    );
}

import { useEffect, useRef, useState } from 'react';
import { CloudUpload, FileText, Image as ImageIcon, Upload, X } from 'lucide-react';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';

export const SIGNED_FORM_MAX_FILES = 3;
export const SIGNED_FORM_MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = ['.pdf', '.jpg', '.jpeg', '.png'];

export interface EformSignedUploadBoxProps {
    files: File[];
    onChange: (files: File[]) => void;
    hint?: string;
    showPreview?: boolean;
    onValidationError?: (msg: string) => void;
}

const formatBytes = (size: number): string =>
    size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;

const fileExt = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.slice(dot).toLowerCase() : '';
};

type PreviewState =
    | { file: File; kind: 'pdf'; data: ArrayBuffer }
    | { file: File; kind: 'image'; url: string }
    | null;

/**
 * Shared dropzone + file list + first-file preview for attaching 1-3 signed E-Form files (PDF/JPG/PNG <= 10 MB).
 * Used both in Create E-Form Step 7 and in UploadSignedFormDialog.
 */
export function EformSignedUploadBox({
    files,
    onChange,
    hint,
    showPreview = true,
    onValidationError,
}: EformSignedUploadBoxProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [dragOver, setDragOver] = useState(false);
    const [localError, setLocalError] = useState('');
    const [preview, setPreview] = useState<PreviewState>(null);
    const firstFile = showPreview ? files[0] ?? null : null;

    useEffect(() => {
        if (!firstFile) return undefined;
        let cancelled = false;
        let objectUrl: string | null = null;
        if (firstFile.type === 'application/pdf' || fileExt(firstFile.name) === '.pdf') {
            void firstFile.arrayBuffer().then((data) => {
                if (!cancelled) setPreview({ file: firstFile, kind: 'pdf', data });
            });
        } else if (firstFile.type.startsWith('image/') || ['.jpg', '.jpeg', '.png'].includes(fileExt(firstFile.name))) {
            objectUrl = URL.createObjectURL(firstFile);
            queueMicrotask(() => {
                if (!cancelled && objectUrl) setPreview({ file: firstFile, kind: 'image', url: objectUrl });
            });
        }
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [firstFile]);

    const activePreview = firstFile && preview?.file === firstFile ? preview : null;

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

            {activePreview && (
                <div className="up-prev" style={{ marginTop: 10 }}>
                    <b className="up-prev__cap" style={{ display: 'block', fontSize: 12.5, marginBottom: 6 }}>
                        Pratinjau · {activePreview.file.name}
                    </b>
                    <div className="pv-frame" style={{ maxHeight: 300 }}>
                        {activePreview.kind === 'pdf'
                            ? <PdfCanvasViewer data={activePreview.data} label={`Pratinjau ${activePreview.file.name}`} maxWidth={480} />
                            : <img src={activePreview.url} alt={`Pratinjau ${activePreview.file.name}`} style={{ maxWidth: '100%', maxHeight: 270, objectFit: 'contain' }} />}
                    </div>
                </div>
            )}
        </div>
    );
}

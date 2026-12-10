import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Loader2, FileText, ExternalLink, PenLine } from 'lucide-react';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';
import { useAuth } from '@/stores/useAuth';
import { useEscapeLayer } from '@/lib/escapeLayers';
import { SignoffEditor } from './SignoffEditor';
import { SignoffLayout, builtInSignoff, signoffTypeOf, withSignoff } from '../signoff';

const CAN_SAVE_DEFAULT_ROLES = ['ADMIN', 'MANAGER'];

interface PDFPreviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    pdfUrl: string;
    filename: string;
    title: string;
}

export const PDFPreviewModal: React.FC<PDFPreviewModalProps> = ({
    isOpen,
    onClose,
    pdfUrl,
    filename,
    title,
}) => {
    const [loading, setLoading] = useState(true);
    const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const { user } = useAuth();
    const signoffType = signoffTypeOf(pdfUrl);
    const siteId = new URLSearchParams(pdfUrl.split('?')[1] ?? '').get('siteId');
    const signoffUrl = signoffType ? `/reports/signoff/${signoffType}${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}` : null;
    const canSaveDefault = CAN_SAVE_DEFAULT_ROLES.includes(user?.role || '');
    const [editorOpen, setEditorOpen] = useState(false);
    const [draft, setDraft] = useState<SignoffLayout | null>(null);
    /** Layout used for this preview only; null = the saved default (or built-in) chosen by the server. */
    const [applied, setApplied] = useState<SignoffLayout | null>(null);
    const [savingSignoff, setSavingSignoff] = useState(false);

    // A new document starts clean: closed editor, no one-off layout.
    useEffect(() => {
        setEditorOpen(false);
        setDraft(null);
        setApplied(null);
    }, [pdfUrl]);

    const openEditor = async () => {
        setEditorOpen(true);
        if (draft || !signoffType || !signoffUrl) return;
        try {
            const res = await api.get(signoffUrl);
            setDraft(res.data?.data ?? builtInSignoff(signoffType));
        } catch (err) {
            logger.error('Failed to load sign-off layout:', err);
            setDraft(builtInSignoff(signoffType));
        }
    };

    const saveDefault = async () => {
        if (!draft || !signoffUrl) return;
        setSavingSignoff(true);
        try {
            await api.put(signoffUrl, draft);
            setApplied(null); // the saved default now matches the draft; reload from the server
            toast.success('Tanda tangan default disimpan');
        } catch (err) {
            logger.error('Failed to save sign-off layout:', err);
            toast.error('Gagal menyimpan tanda tangan default');
        } finally {
            setSavingSignoff(false);
        }
    };

    const resetDefault = async () => {
        if (!signoffUrl || !signoffType) return;
        setSavingSignoff(true);
        try {
            await api.delete(signoffUrl);
            setDraft(builtInSignoff(signoffType));
            setApplied(null);
            toast.success('Tanda tangan dikembalikan ke bawaan');
        } catch (err) {
            logger.error('Failed to reset sign-off layout:', err);
            toast.error('Gagal mengembalikan tanda tangan');
        } finally {
            setSavingSignoff(false);
        }
    };

    const fetchUrl = withSignoff(pdfUrl, applied);

    useEffect(() => {
        if (!isOpen || !pdfUrl) return;
        let cancelled = false;
        let createdUrl: string | null = null;
        setLoading(true);
        setError(null);

        api.get(fetchUrl, { responseType: 'blob' })
            .then((response) => {
                if (cancelled) return;
                const blob = new Blob([response.data as BlobPart], { type: 'application/pdf' });
                createdUrl = window.URL.createObjectURL(blob);
                setPdfBlobUrl(createdUrl);
                setLoading(false);
            })
            .catch((err) => {
                if (cancelled) return;
                logger.error('Failed to load PDF preview:', err);
                setError('Failed to load preview');
                setLoading(false);
            });

        return () => {
            cancelled = true;
            if (createdUrl) {
                window.URL.revokeObjectURL(createdUrl);
            }
        };
    }, [isOpen, pdfUrl, fetchUrl]);

    // One layer per Esc: the sign-off editor closes first, then the preview; neither leaks to the page below.
    const dialogRef = useRef<HTMLDivElement>(null);
    useEscapeLayer(isOpen, () => (editorOpen ? setEditorOpen(false) : onClose()), dialogRef);

    const handleDownload = () => {
        if (pdfBlobUrl) {
            const link = document.createElement('a');
            link.href = pdfBlobUrl;
            link.setAttribute('download', filename);
            document.body.appendChild(link);
            link.click();
            link.remove();
            toast.success('PDF downloaded!', { description: filename });
            onClose();
        }
    };

    const handleOpenInNewTab = () => {
        if (pdfBlobUrl) {
            const link = document.createElement('a');
            link.href = pdfBlobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
        }
    };

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                onClick={onClose}
            />

            {/* Modal */}
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Pratinjau PDF" className="relative bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-[90vw] max-w-5xl h-[85vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-700">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-xl">
                            <FileText className="w-5 h-5 text-red-600 dark:text-red-400" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-slate-800 dark:text-white">
                                {title}
                            </h2>
                            <p className="text-xs text-slate-500">{filename}</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {signoffType && (
                            <button
                                onClick={() => (editorOpen ? setEditorOpen(false) : void openEditor())}
                                aria-pressed={editorOpen}
                                className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                            >
                                <PenLine className="w-4 h-4" />
                                Tanda tangan
                            </button>
                        )}
                        <button
                            onClick={handleOpenInNewTab}
                            disabled={!pdfBlobUrl}
                            className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
                        >
                            <ExternalLink className="w-4 h-4" />
                            Open in New Tab
                        </button>
                        <button
                            onClick={handleDownload}
                            disabled={!pdfBlobUrl}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-500 hover:bg-red-600 rounded-lg transition-colors disabled:opacity-50"
                        >
                            <Download className="w-4 h-4" />
                            Download PDF
                        </button>
                        <button
                            onClick={onClose}
                            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                <div className="flex flex-1 min-h-0">
                {/* Content */}
                <div className="flex-1 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    {loading && (
                        <div className="flex flex-col items-center justify-center h-full gap-4">
                            <Loader2 className="w-10 h-10 text-red-500 animate-spin" />
                            <p className="text-slate-600 dark:text-slate-300 font-medium">
                                Generating preview...
                            </p>
                        </div>
                    )}

                    {error && (
                        <div className="flex flex-col items-center justify-center h-full gap-4">
                            <FileText className="w-12 h-12 text-slate-400" />
                            <p className="text-red-600 dark:text-red-400 font-medium">{error}</p>
                            <button
                                onClick={onClose}
                                className="px-4 py-2 text-sm font-medium text-white bg-slate-500 hover:bg-slate-600 rounded-lg transition-colors"
                            >
                                Close
                            </button>
                        </div>
                    )}

                    {!loading && !error && pdfBlobUrl && (
                        <iframe
                            src={pdfBlobUrl}
                            className="w-full h-full border-0"
                            title="PDF Preview"
                        />
                    )}
                </div>
                {editorOpen && signoffType && (
                    draft ? (
                        <SignoffEditor
                            value={draft}
                            onChange={setDraft}
                            onApply={() => setApplied(draft)}
                            onSaveDefault={canSaveDefault ? saveDefault : undefined}
                            onReset={canSaveDefault ? resetDefault : undefined}
                            busy={savingSignoff}
                        />
                    ) : (
                        <div className="w-80 shrink-0 flex items-center justify-center border-l border-slate-200 dark:border-slate-700">
                            <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
                        </div>
                    )
                )}
                </div>
            </div>
        </div>,
        document.body
    );
};

// Hook for managing PDF preview state
export const usePDFPreview = () => {
    const [isOpen, setIsOpen] = useState(false);
    const [previewConfig, setPreviewConfig] = useState<{
        url: string;
        filename: string;
        title: string;
    } | null>(null);

    const openPreview = (url: string, filename: string, title: string) => {
        setPreviewConfig({ url, filename, title });
        setIsOpen(true);
    };

    const closePreview = () => {
        setIsOpen(false);
        setPreviewConfig(null);
    };

    return {
        isOpen,
        previewConfig,
        openPreview,
        closePreview,
    };
};

export default PDFPreviewModal;

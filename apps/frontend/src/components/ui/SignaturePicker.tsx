import React, { useEffect, useRef, useState } from 'react';
import { Check, FileSignature, ImagePlus, Pencil, PenLine, RotateCcw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SignaturePad } from '@/components/ui/SignaturePad';
import { SignatureCleanupPreview } from '@/components/ui/SignatureCleanupPreview';
import { useSavedSignature } from '@/features/settings/hooks/useSavedSignature';
import { useAuth } from '@/stores/useAuth';
import {
  cleanupSignatureDataUrl,
  validateSignatureFile,
  type CleanedSignaturePreview,
} from '@/lib/signatureCleanup';
import './signature-picker.css';

export type SignatureMode = 'saved' | 'hand' | 'upload';

export interface SignatureSelection {
  signatureData: string | null;
  useSavedSignature: boolean;
  signatureSource: 'saved' | 'draw' | 'upload';
  saveForNext: boolean;
}

export function toSignaturePayload(selection: SignatureSelection | null): Record<string, unknown> {
  if (!selection) return {};
  if (selection.useSavedSignature) {
    return {
      useSavedSignature: true,
      signatureSource: 'saved',
    };
  }
  return {
    ...(selection.signatureData ? { signatureData: selection.signatureData } : {}),
    signatureSource: selection.signatureSource,
    ...(selection.saveForNext ? { saveForNext: true } : {}),
  };
}

interface SignaturePickerProps {
  signerName: string;
  onChange: (selection: SignatureSelection | null) => void;
  submitActionLabel?: string;
}

const formatToday = () =>
  new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Unified signature selector wrapping `SignaturePad` across all 5 signing places.
 * Uses saved signature by default when available; otherwise lets user draw or upload with an opt-in save checkbox.
 */
export const SignaturePicker: React.FC<SignaturePickerProps> = ({
  signerName,
  onChange,
  submitActionLabel = 'Setujui & tanda tangani',
}) => {
  const { user } = useAuth();
  const { hasSignature, previewUrl } = useSavedSignature();
  const [mode, setMode] = useState<SignatureMode>('hand');
  const [saveForNext, setSaveForNext] = useState(true);
  const [drawnDataUrl, setDrawnDataUrl] = useState<string | null>(null);
  const [uploadPreview, setUploadPreview] = useState<CleanedSignaturePreview | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const userPickedModeRef = useRef(false);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const settingsHref = user?.role === 'USER' ? '/client/profile?tab=signature' : '/settings/signature';

  // Auto-select saved signature once loaded if user has not manually switched away
  useEffect(() => {
    if (hasSignature && previewUrl && !userPickedModeRef.current) {
      setMode('saved');
      onChangeRef.current({
        signatureData: previewUrl,
        useSavedSignature: true,
        signatureSource: 'saved',
        saveForNext: false,
      });
    }
  }, [hasSignature, previewUrl]);

  const effectiveMode: SignatureMode = mode === 'saved' && !hasSignature ? 'hand' : mode;

  const selectMode = (nextMode: SignatureMode) => {
    userPickedModeRef.current = true;
    setMode(nextMode);
    setUploadError(null);
    if (nextMode === 'saved' && hasSignature && previewUrl) {
      onChange({
        signatureData: previewUrl,
        useSavedSignature: true,
        signatureSource: 'saved',
        saveForNext: false,
      });
      return;
    }
    if (nextMode === 'hand') {
      onChange(
        drawnDataUrl
          ? {
              signatureData: drawnDataUrl,
              useSavedSignature: false,
              signatureSource: 'draw',
              saveForNext: !hasSignature && saveForNext,
            }
          : null,
      );
      return;
    }
    onChange(
      uploadPreview
        ? {
            signatureData: uploadPreview.cleanedDataUrl,
            useSavedSignature: false,
            signatureSource: 'upload',
            saveForNext: !hasSignature && saveForNext,
          }
        : null,
    );
  };

  const handleDrawSave = (dataUrl: string) => {
    userPickedModeRef.current = true;
    setDrawnDataUrl(dataUrl);
    onChange({
      signatureData: dataUrl,
      useSavedSignature: false,
      signatureSource: 'draw',
      saveForNext: !hasSignature && saveForNext,
    });
  };

  const handleDrawClear = () => {
    setDrawnDataUrl(null);
    if (effectiveMode === 'hand') onChange(null);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    userPickedModeRef.current = true;
    setUploadError(null);
    try {
      const rawDataUrl = await validateSignatureFile(file);
      const cleaned = await cleanupSignatureDataUrl(rawDataUrl, file.size);
      setUploadPreview(cleaned);
      onChange({
        signatureData: cleaned.cleanedDataUrl,
        useSavedSignature: false,
        signatureSource: 'upload',
        saveForNext: !hasSignature && saveForNext,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal memproses gambar tanda tangan.');
      setUploadPreview(null);
      onChange(null);
    }
  };

  const handleToggleSaveNext = (checked: boolean) => {
    setSaveForNext(checked);
    if (effectiveMode === 'hand' && drawnDataUrl) {
      onChange({
        signatureData: drawnDataUrl,
        useSavedSignature: false,
        signatureSource: 'draw',
        saveForNext: checked,
      });
    } else if (effectiveMode === 'upload' && uploadPreview) {
      onChange({
        signatureData: uploadPreview.cleanedDataUrl,
        useSavedSignature: false,
        signatureSource: 'upload',
        saveForNext: checked,
      });
    }
  };

  const options: Array<{ id: SignatureMode; label: string; icon: React.ReactNode }> = [
    ...(hasSignature ? [{ id: 'saved' as const, label: 'TTD tersimpan', icon: <FileSignature aria-hidden="true" /> }] : []),
    { id: 'hand', label: 'Gambar tangan', icon: <PenLine aria-hidden="true" /> },
    { id: 'upload', label: 'Unggah gambar', icon: <ImagePlus aria-hidden="true" /> },
  ];

  const renderSaveFooter = () =>
    !hasSignature ? (
      <label className="sp-check">
        <input
          type="checkbox"
          checked={saveForNext}
          onChange={(e) => handleToggleSaveNext(e.target.checked)}
        />
        <span>
          <b>Simpan TTD ini untuk berikutnya</b>
          <br />
          <small className="text-muted-foreground">
            Berikutnya cukup pilih TTD tersimpan. Bisa diganti di Settings › Tanda tangan saya.
          </small>
        </span>
      </label>
    ) : (
      <p className="sp-hint px-1">Dipakai untuk kali ini saja. TTD tersimpan Anda tidak berubah.</p>
    );

  return (
    <div className="sp-wrap">
      <div className="sp-seg" role="radiogroup" aria-label="Cara tanda tangan">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={effectiveMode === opt.id}
            className={effectiveMode === opt.id ? 'is-on' : ''}
            onClick={() => selectMode(opt.id)}
          >
            {opt.icon}
            {opt.label}
          </button>
        ))}
      </div>

      {!hasSignature && (
        <p className="sp-hint">
          Belum punya TTD tersimpan. Gambar atau unggah sekali, centang <b>Simpan TTD ini untuk berikutnya</b>, dan lain kali tinggal klik.
        </p>
      )}

      {effectiveMode === 'saved' && hasSignature && previewUrl && (
        <>
          <div className="sp-card is-solid">
            <div className="hd">
              <span>
                <PenLine aria-hidden="true" />
                Tanda tangan saya
              </span>
              <span className="sp-ready">
                <Check aria-hidden="true" />
                Siap dipakai
              </span>
            </div>
            <div className="sp-saved sig-checker">
              <img src={previewUrl} alt="TTD tersimpan" />
            </div>
            <div className="sp-foot">
              <dl>
                <dt>Ditandatangani oleh</dt>
                <dd>{signerName || '—'}</dd>
                <dd className="s">{formatToday()}</dd>
              </dl>
              <span className="flex flex-wrap gap-3">
                <button type="button" className="sp-link" onClick={() => selectMode('hand')}>
                  <Pencil aria-hidden="true" />
                  Gambar tangan kali ini
                </button>
                <button type="button" className="sp-link" onClick={() => selectMode('upload')}>
                  <ImagePlus aria-hidden="true" />
                  Unggah kali ini
                </button>
              </span>
            </div>
          </div>
          <p className="sp-hint">
            Periksa tanda tangan di atas. Klik <b>{submitActionLabel}</b> untuk memakainya.{' '}
            <a className="sp-link inline-flex" href={settingsHref}>
              Kelola di Settings
            </a>
          </p>
        </>
      )}

      {effectiveMode === 'hand' && (
        <>
          <SignaturePad signerName={signerName} onSave={handleDrawSave} onClear={handleDrawClear} />
          {renderSaveFooter()}
        </>
      )}

      {effectiveMode === 'upload' && (
        <>
          {uploadPreview ? (
            <div className="sp-card">
              <div className="hd">
                <span>
                  <ImagePlus aria-hidden="true" />
                  Unggah gambar
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-lg text-xs font-semibold"
                  onClick={() => {
                    setUploadPreview(null);
                    setUploadError(null);
                    onChange(null);
                  }}
                >
                  <RotateCcw size={13} className="mr-1.5" aria-hidden="true" />
                  Pilih ulang
                </Button>
              </div>
              <SignatureCleanupPreview preview={uploadPreview} afterCaption="yang dipakai" />
              <div className="sp-foot">
                <dl>
                  <dt>Ditandatangani oleh</dt>
                  <dd>{signerName || '—'}</dd>
                  <dd className="s">{formatToday()}</dd>
                </dl>
                <span className="sp-ready">
                  <Check aria-hidden="true" />
                  Siap dipakai
                </span>
              </div>
            </div>
          ) : (
            <div className="sp-card">
              <div className="hd">
                <span>
                  <ImagePlus aria-hidden="true" />
                  Unggah gambar
                </span>
              </div>
              <label
                className={`sig-box is-empty ${dragOver ? 'is-dragover' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void handleFile(e.dataTransfer.files?.[0]);
                }}
              >
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  aria-label="Pilih gambar tanda tangan"
                  onChange={(e) => {
                    void handleFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <span>
                  <span className="mx-auto mb-2 grid h-11 w-11 place-items-center rounded-xl bg-muted">
                    <Upload size={18} aria-hidden="true" />
                  </span>
                  <b className="block text-sm text-foreground">Seret gambar ke sini atau klik untuk memilih</b>
                  <small className="text-xs text-muted-foreground">
                    PNG atau JPG · maks 2 MB · otomatis dirapikan
                  </small>
                </span>
              </label>
              {uploadError && (
                <p role="alert" className="mt-2 text-xs font-medium text-destructive">
                  {uploadError}
                </p>
              )}
            </div>
          )}
          {renderSaveFooter()}
        </>
      )}
    </div>
  );
};

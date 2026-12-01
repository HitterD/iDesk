import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  ImagePlus,
  Info,
  Loader2,
  Pencil,
  PenLine,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SignatureCleanupPreview } from '@/components/ui/SignatureCleanupPreview';
import {
  cleanupSignatureDataUrl,
  formatKb,
  validateSignatureFile,
  type CleanedSignaturePreview,
} from '@/lib/signatureCleanup';
import { deleteMySignature, saveMySignature } from '../api/signature.api';
import { useSavedSignature } from '../hooks/useSavedSignature';
import '@/components/ui/signature-picker.css';

const SETTINGS_CANVAS_HEIGHT = 180;

export const MySignatureSettings: React.FC = () => {
  const { meta, hasSignature, previewUrl, loading } = useSavedSignature();
  const [replacing, setReplacing] = useState(false);
  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [preview, setPreview] = useState<CleanedSignaturePreview | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const resetEditor = () => {
    setPreview(null);
    setSourceFile(null);
    setDrawn(false);
    setError(null);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  useEffect(() => {
    if (mode !== 'draw' || preview || (hasSignature && !replacing)) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const setup = () => {
      const w = canvas.parentElement?.clientWidth ?? 0;
      if (w > 0 && (canvas.width !== w || canvas.height !== SETTINGS_CANVAS_HEIGHT)) {
        canvas.width = w;
        canvas.height = SETTINGS_CANVAS_HEIGHT;
        setDrawn(false);
      }
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1e293b';
    };

    setup();
    window.addEventListener('resize', setup);
    return () => window.removeEventListener('resize', setup);
  }, [mode, preview, hasSignature, replacing]);

  const coords = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (r.width ? c.width / r.width : 1),
      y: (e.clientY - r.top) * (r.height ? c.height / r.height : 1),
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    e.preventDefault();
    try {
      c.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    const { x, y } = coords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
    setIsDrawing(true);
    setDrawn(true);
    setError(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    e.preventDefault();
    const { x, y } = coords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDraw = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    canvasRef.current?.getContext('2d')?.beginPath();
  };

  const handleCleanupDraw = async () => {
    const c = canvasRef.current;
    if (!c || !drawn) return;
    setError(null);
    try {
      const raw = c.toDataURL('image/png');
      const cleaned = await cleanupSignatureDataUrl(raw);
      setSourceFile(null);
      setPreview(cleaned);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal merapikan gambar tanda tangan.');
    }
  };

  const handleUploadFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const raw = await validateSignatureFile(file);
      const cleaned = await cleanupSignatureDataUrl(raw, file.size);
      setSourceFile(file);
      setPreview(cleaned);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Berkas gambar tidak valid.');
    }
  };

  const handleSave = async (useOriginal: boolean) => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      if (useOriginal && sourceFile) {
        await saveMySignature({ file: sourceFile, keepOriginal: true });
      } else {
        await saveMySignature({
          dataUrl: useOriginal ? preview.originalDataUrl : preview.cleanedDataUrl,
          keepOriginal: true,
        });
      }
      toast.success('Tanda tangan tersimpan berhasil diperbarui.');
      setReplacing(false);
      resetEditor();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Gagal menyimpan tanda tangan.';
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteMySignature();
      toast.success('Tanda tangan tersimpan dihapus.');
      setConfirmDelete(false);
      setReplacing(false);
      resetEditor();
    } catch {
      toast.error('Gagal menghapus tanda tangan.');
    } finally {
      setBusy(false);
    }
  };

  const updatedLabel = meta.updatedAt
    ? new Date(meta.updatedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Baru saja';

  return (
    <div className="space-y-4">
      <div className="set-head">
        <div className="min-w-0">
          <h2 className="set-title">Tanda tangan saya</h2>
          <p className="set-sub">
            Satu tanda tangan tersimpan untuk semua persetujuan dan formulir Anda. Anda tetap bisa menggambar tangan setiap kali.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="sig-card flex items-center gap-2 py-8 justify-center text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memuat tanda tangan tersimpan…
        </div>
      ) : hasSignature && previewUrl && !replacing ? (
        <div className="sig-card">
          <div className="sig-meta">
            <span className="sig-chip-ok">
              <Check aria-hidden="true" />
              Tersimpan
            </span>
            <span>
              Diperbarui <b>{updatedLabel}</b>
            </span>
            <span>
              {meta.sizeBytes ? formatKb(meta.sizeBytes) : '—'}
              {meta.width && meta.height ? ` · ${meta.width}×${meta.height} px` : ''} · PNG transparan
            </span>
          </div>

          <div className="sig-box sig-checker" aria-label="TTD tersimpan">
            <img src={previewUrl} alt="TTD tersimpan" />
          </div>

          <div className="sig-actions">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                resetEditor();
                setReplacing(true);
              }}
            >
              <Pencil size={13} className="mr-1.5" aria-hidden="true" />
              Ganti
            </Button>
            {!confirmDelete ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={13} className="mr-1.5" aria-hidden="true" />
                Hapus
              </Button>
            ) : (
              <span className="inline-flex items-center gap-2">
                <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void handleDelete()}>
                  Ya, hapus
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  Batal
                </Button>
              </span>
            )}
            <span className="sp" />
            <small className="text-xs text-muted-foreground">Dipakai otomatis saat Anda menandatangani.</small>
          </div>
        </div>
      ) : (
        <div className="sig-card">
          {replacing && (
            <div className="flex items-center justify-between gap-2">
              <p className="sp-hint">Tanda tangan baru akan menggantikan yang tersimpan sekarang.</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setReplacing(false);
                  resetEditor();
                }}
              >
                Batal ganti
              </Button>
            </div>
          )}

          <div className="sig-tabs" role="tablist" aria-label="Sumber tanda tangan">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'draw'}
              className={mode === 'draw' ? 'is-on' : ''}
              onClick={() => {
                setMode('draw');
                resetEditor();
              }}
            >
              <PenLine aria-hidden="true" />
              Gambar di sini
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'upload'}
              className={mode === 'upload' ? 'is-on' : ''}
              onClick={() => {
                setMode('upload');
                resetEditor();
              }}
            >
              <ImagePlus aria-hidden="true" />
              Unggah gambar
            </button>
          </div>

          {preview ? (
            <>
              <SignatureCleanupPreview preview={preview} afterCaption="yang akan disimpan" />
              <div className="sig-actions">
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={resetEditor}>
                  <RotateCcw size={13} className="mr-1.5" aria-hidden="true" />
                  Pilih ulang
                </Button>
                <span className="sp" />
                {mode === 'upload' && (
                  <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void handleSave(true)}>
                    Pakai gambar asli
                  </Button>
                )}
                <Button type="button" size="sm" disabled={busy} onClick={() => void handleSave(false)}>
                  <Save size={13} className="mr-1.5" aria-hidden="true" />
                  {busy ? 'Menyimpan…' : 'Simpan TTD'}
                </Button>
              </div>
            </>
          ) : mode === 'draw' ? (
            <>
              <div className="sig-box">
                <canvas
                  ref={canvasRef}
                  height={SETTINGS_CANVAS_HEIGHT}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={stopDraw}
                  onPointerCancel={stopDraw}
                  onPointerLeave={stopDraw}
                />
                {!drawn && <div className="ph">Tanda tangan di sini</div>}
              </div>
              <div className="sig-actions">
                <Button type="button" variant="ghost" size="sm" disabled={!drawn} onClick={resetEditor}>
                  <Eraser size={13} className="mr-1.5" aria-hidden="true" />
                  Bersihkan
                </Button>
                <span className="sp" />
                <Button type="button" size="sm" disabled={!drawn} onClick={() => void handleCleanupDraw()}>
                  <Wand2 size={13} className="mr-1.5" aria-hidden="true" />
                  Rapikan &amp; pratinjau
                </Button>
              </div>
            </>
          ) : (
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
                void handleUploadFile(e.dataTransfer.files?.[0]);
              }}
            >
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                aria-label="Pilih gambar tanda tangan"
                onChange={(e) => {
                  void handleUploadFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <span>
                <span className="mx-auto mb-2 grid h-11 w-11 place-items-center rounded-xl bg-muted">
                  <Upload size={18} aria-hidden="true" />
                </span>
                <b className="block text-sm text-foreground">Seret gambar ke sini atau klik untuk memilih</b>
                <small className="text-xs text-muted-foreground">
                  PNG atau JPG · maks 2 MB · latar polos lebih baik
                </small>
              </span>
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}
        </div>
      )}

      <div className="sig-note">
        <Info aria-hidden="true" />
        <span>
          <b>Dokumen yang sudah ditandatangani tidak berubah</b> bila Anda mengganti atau menghapus tanda tangan ini. Setiap dokumen menyimpan salinan TTD pada saat Anda menandatangani.
        </span>
      </div>
    </div>
  );
};

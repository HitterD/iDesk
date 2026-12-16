import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Loader2, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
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
import { SetHead } from './SettingsParts';
import { SetEmpty, SetGroup, SetSeg } from './SettingsLayout';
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

  const startReplace = () => { resetEditor(); setReplacing(true); };
  const cancelReplace = () => { setReplacing(false); resetEditor(); };
  const switchMode = (next: 'draw' | 'upload') => { setMode(next); resetEditor(); };

  return (
    <div>
      <SetHead title="Tanda tangan" sub="Satu tanda tangan tersimpan untuk semua persetujuan dan formulir Anda. Anda tetap bisa menggambar langsung setiap kali." />

      {loading ? (
        <SetGroup><SetEmpty><Loader2 className="inline h-4 w-4 animate-spin mr-2" aria-hidden="true" />Memuat tanda tangan tersimpan…</SetEmpty></SetGroup>
      ) : hasSignature && previewUrl && !replacing ? (
        <SetGroup
          title="Tanda tangan tersimpan"
          sub={<>Diperbarui {updatedLabel} · {meta.sizeBytes ? formatKb(meta.sizeBytes) : '—'}{meta.width && meta.height ? ` · ${meta.width}×${meta.height} px` : ''} · PNG transparan</>}
          actions={confirmDelete ? (
            <>
              <span className="text-xs text-[var(--td-text-3)]">Hapus tanda tangan ini?</span>
              <Button type="button" variant="subtle" size="sm" disabled={busy} onClick={() => setConfirmDelete(false)}>Batal</Button>
              <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void handleDelete()}>Ya, hapus</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="subtle" size="sm" onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden="true" />Hapus</Button>
              <Button type="button" variant="soft" size="sm" onClick={startReplace}><Pencil aria-hidden="true" />Ganti</Button>
            </>
          )}
          flush
        >
          <div className="sig-pad">
            <div className="sig-box sig-checker" aria-label="Tanda tangan tersimpan">
              <img src={previewUrl} alt="Tanda tangan tersimpan" />
            </div>
          </div>
        </SetGroup>
      ) : (
        <SetGroup
          title={replacing ? 'Ganti tanda tangan' : 'Buat tanda tangan'}
          sub={replacing ? 'Yang baru akan menggantikan tanda tangan tersimpan.' : undefined}
          actions={(
            <>
              {replacing && <Button type="button" variant="subtle" size="sm" onClick={cancelReplace}>Batal ganti</Button>}
              <SetSeg label="Sumber tanda tangan" value={mode} options={SIGN_MODES} onChange={switchMode} />
            </>
          )}
          flush
        >
          <div className="sig-pad">
            {preview ? (
              <>
                <SignatureCleanupPreview preview={preview} afterCaption="yang akan disimpan" />
                <div className="sig-actions">
                  <Button type="button" variant="subtle" size="sm" disabled={busy} onClick={resetEditor}><RotateCcw aria-hidden="true" />Pilih ulang</Button>
                  <span className="sp" />
                  {mode === 'upload' && <Button type="button" variant="soft" size="sm" disabled={busy} onClick={() => void handleSave(true)}>Pakai gambar asli</Button>}
                  <Button type="button" variant="primary" size="sm" disabled={busy} loading={busy} onClick={() => void handleSave(false)}>Simpan tanda tangan</Button>
                </div>
              </>
            ) : mode === 'draw' ? (
              <>
                <div className="sig-box">
                  <canvas ref={canvasRef} height={SETTINGS_CANVAS_HEIGHT} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
                    onPointerUp={stopDraw} onPointerCancel={stopDraw} onPointerLeave={stopDraw} aria-label="Area menggambar tanda tangan" />
                  {!drawn && <div className="ph">Tanda tangan di sini</div>}
                </div>
                <div className="sig-actions">
                  <Button type="button" variant="subtle" size="sm" disabled={!drawn} onClick={resetEditor}><Eraser aria-hidden="true" />Bersihkan</Button>
                  <span className="sp" />
                  <Button type="button" variant="primary" size="sm" disabled={!drawn} onClick={() => void handleCleanupDraw()}>Rapikan dan pratinjau</Button>
                </div>
              </>
            ) : (
              <SignatureDrop dragOver={dragOver} setDragOver={setDragOver} onFile={(file) => void handleUploadFile(file)} />
            )}
            {error && <p role="alert" className="set-err">{error}</p>}
          </div>
        </SetGroup>
      )}

      <p className="set-foot-note">
        Dokumen yang sudah ditandatangani tidak berubah bila tanda tangan ini diganti atau dihapus, karena setiap dokumen menyimpan salinannya sendiri.
      </p>
    </div>
  );
};

const SIGN_MODES = [
  { value: 'draw', label: 'Gambar' },
  { value: 'upload', label: 'Unggah' },
] as const;

const SignatureDrop: React.FC<{ dragOver: boolean; setDragOver: (v: boolean) => void; onFile: (file: File | undefined) => void }> = ({ dragOver, setDragOver, onFile }) => (
  <label
    className={`sig-box is-empty ${dragOver ? 'is-dragover' : ''}`}
    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
    onDragLeave={() => setDragOver(false)}
    onDrop={(e) => { e.preventDefault(); setDragOver(false); onFile(e.dataTransfer.files?.[0]); }}
  >
    <input type="file" accept="image/png,image/jpeg" className="sr-only" aria-label="Pilih gambar tanda tangan"
      onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
    <span>
      <Upload size={18} className="mx-auto mb-2 text-[var(--td-text-3)]" aria-hidden="true" />
      <b className="block text-sm text-foreground">Seret gambar ke sini atau klik untuk memilih</b>
      <small className="text-xs text-muted-foreground">PNG atau JPG, maksimal 2 MB. Latar polos lebih baik.</small>
    </span>
  </label>
);

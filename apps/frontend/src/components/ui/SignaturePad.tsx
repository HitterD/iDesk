import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Eraser, Check, PenLine } from 'lucide-react';

export interface SignaturePadProps {
  onSave: (dataUrl: string) => void;
  onClear?: () => void;
  signerName: string;
}

const CANVAS_HEIGHT = 180;

/**
 * Ink colour is fixed rather than theme-derived: the canvas is exported as a PNG
 * and archived with the request, so the stroke must stay legible on the white
 * signature sheet in the PDF regardless of the theme it was drawn in.
 */
const INK_COLOR = '#1e293b';

const applyCtxStyles = (ctx: CanvasRenderingContext2D) => {
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK_COLOR;
};

const formatToday = () =>
  new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

export const SignaturePad: React.FC<SignaturePadProps> = ({ onSave, onClear, signerName }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const dirtyRef = useRef(false);
  const onClearRef = useRef(onClear);

  useEffect(() => {
    onClearRef.current = onClear;
  }, [onClear]);

  useEffect(() => {
    dirtyRef.current = hasSignature || isLocked;
  }, [hasSignature, isLocked]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resizeCanvas = () => {
      const parent = canvas.parentElement;
      const nextWidth = parent?.clientWidth ?? 0;
      if (nextWidth > 0 && (canvas.width !== nextWidth || canvas.height !== CANVAS_HEIGHT)) {
        const wasDirty = dirtyRef.current;
        canvas.width = nextWidth;
        canvas.height = CANVAS_HEIGHT;
        applyCtxStyles(ctx);
        if (wasDirty) {
          dirtyRef.current = false;
          setIsDrawing(false);
          setHasSignature(false);
          setIsLocked(false);
          onClearRef.current?.();
        }
      } else {
        applyCtxStyles(ctx);
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    return () => window.removeEventListener('resize', resizeCanvas);
  }, []);

  const canvasCoords = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isLocked) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    e.preventDefault();
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // jsdom / unsupported environments ignore setPointerCapture
    }
    const { x, y } = canvasCoords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
    setIsDrawing(true);
    setHasSignature(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || isLocked) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    e.preventDefault();
    const { x, y } = canvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSignature(true);
  };

  const stopDrawing = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    setIsDrawing(false);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx) ctx.beginPath();
    if (e && canvas) {
      try {
        if (canvas.hasPointerCapture?.(e.pointerId)) {
          canvas.releasePointerCapture?.(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx && canvas) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      applyCtxStyles(ctx);
      dirtyRef.current = false;
      setIsDrawing(false);
      setHasSignature(false);
      setIsLocked(false);
      onClear?.();
    }
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (canvas && hasSignature) {
      const dataUrl = canvas.toDataURL('image/png');
      onSave(dataUrl);
      setIsLocked(true);
    }
  };

  return (
    <div className="sp-card">
      <div className="hd">
        <span>
          <PenLine size={14} className="text-primary" aria-hidden="true" />
          Tanda tangan digital
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={clear}
          disabled={!hasSignature}
          className="h-8 rounded-lg text-xs font-semibold"
        >
          <Eraser size={13} className="mr-1.5" aria-hidden="true" /> Bersihkan
        </Button>
      </div>

      <div
        className={`sig-box ${isLocked ? 'pointer-events-none opacity-65' : ''}`}
      >
        <canvas
          ref={canvasRef}
          height={CANVAS_HEIGHT}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={stopDrawing}
          onPointerCancel={stopDrawing}
          onPointerLeave={stopDrawing}
          className="h-full w-full touch-none select-none cursor-crosshair"
        />
        {!hasSignature && (
          <div className="ph">Tanda tangan di sini</div>
        )}
      </div>

      <div className="sp-foot">
        <dl>
          <dt>Ditandatangani oleh</dt>
          <dd>{signerName || '—'}</dd>
          <dd className="s">{formatToday()}</dd>
        </dl>

        {!isLocked ? (
          <Button
            type="button"
            onClick={handleSave}
            disabled={!hasSignature}
            className="h-10 rounded-xl px-4 text-sm font-bold"
          >
            <Check size={15} className="mr-2" aria-hidden="true" /> Simpan &amp; kunci
          </Button>
        ) : (
          <span className="sp-ready">
            <Check size={15} aria-hidden="true" /> Terkunci
          </span>
        )}
      </div>
    </div>
  );
};

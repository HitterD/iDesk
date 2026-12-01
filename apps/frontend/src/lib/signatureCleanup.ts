export const SIGNATURE_MAX_INPUT_BYTES = 2 * 1024 * 1024; // 2 MB
export const SIGNATURE_MAX_WIDTH = 600;
export const SIGNATURE_MAX_HEIGHT = 240;
const CROP_PADDING = 8;

export interface CleanedSignaturePreview {
  originalDataUrl: string;
  cleanedDataUrl: string;
  originalBytes: number;
  cleanedBytes: number;
  width: number;
  height: number;
  bgRemoved: boolean;
  cropped: boolean;
  resized: boolean;
}

export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return 0;
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
}

export function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export async function validateSignatureFile(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  const isAllowedExt = name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg');
  const isAllowedMime = ['image/png', 'image/jpeg', 'image/jpg'].includes(file.type.toLowerCase());
  if (!isAllowedExt && !isAllowedMime) {
    throw new Error('Berkas harus berupa gambar PNG atau JPG.');
  }
  if (file.size === 0) {
    throw new Error('Berkas gambar kosong.');
  }
  if (file.size > SIGNATURE_MAX_INPUT_BYTES) {
    throw new Error('Ukuran gambar tanda tangan maksimal 2 MB.');
  }

  // Magic-byte header check on first 8 bytes
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const isPng = header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
  const isJpeg = header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  if (!isPng && !isJpeg) {
    throw new Error('Isi berkas bukan gambar PNG atau JPG yang valid.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gambar tanda tangan tidak dapat dimuat.'));
    img.src = src;
  });
}

/** Removes light background, crops to stroke bounds, and scales within 600x240 PNG. */
export async function cleanupSignatureDataUrl(
  originalDataUrl: string,
  originalBytes = dataUrlBytes(originalDataUrl),
): Promise<CleanedSignaturePreview> {
  const img = await loadImage(originalDataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) {
    throw new Error('Dimensi gambar tanda tangan tidak valid.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung pemrosesan canvas.');
  }

  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;

  // Estimate background luminance from the 4 corners
  const corners = [0, (w - 1) * 4, (h - 1) * w * 4, (h * w - 1) * 4];
  let opaqueLightSum = 0;
  let opaqueLightCount = 0;
  let transparentCorners = 0;
  for (const idx of corners) {
    if (px[idx + 3] <= 24) {
      transparentCorners++;
      continue;
    }
    const lum = 0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2];
    if (lum > 165) {
      opaqueLightSum += lum;
      opaqueLightCount++;
    }
  }
  const bgLum = opaqueLightCount > 0 && transparentCorners < 4 ? opaqueLightSum / opaqueLightCount : null;
  const bgRemoved = bgLum !== null;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      let alpha = px[p + 3];
      if (bgLum !== null && alpha > 0) {
        const lum = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
        if (lum > bgLum - 32) alpha = 0;
        else if (lum > bgLum - 70) alpha = Math.round(alpha * ((bgLum - 32 - lum) / 38));
        px[p + 3] = alpha;
      }
      if (alpha > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new Error('Gambar tanda tangan kosong atau tidak memiliki goresan yang jelas.');
  }

  ctx.putImageData(imgData, 0, 0);

  const left = Math.max(0, minX - CROP_PADDING);
  const top = Math.max(0, minY - CROP_PADDING);
  const cropW = Math.min(w, maxX + CROP_PADDING + 1) - left;
  const cropH = Math.min(h, maxY + CROP_PADDING + 1) - top;
  const cropped = cropW < w || cropH < h;

  const scale = Math.min(1, SIGNATURE_MAX_WIDTH / cropW, SIGNATURE_MAX_HEIGHT / cropH);
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));
  const resized = outW < w || outH < h;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Gagal membuat pratinjau tanda tangan.');
  }
  outCtx.drawImage(canvas, left, top, cropW, cropH, 0, 0, outW, outH);

  const cleanedDataUrl = outCanvas.toDataURL('image/png');
  return {
    originalDataUrl,
    cleanedDataUrl,
    originalBytes,
    cleanedBytes: dataUrlBytes(cleanedDataUrl),
    width: outW,
    height: outH,
    bgRemoved,
    cropped,
    resized,
  };
}

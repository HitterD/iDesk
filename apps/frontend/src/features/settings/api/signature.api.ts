import api from '@/lib/api';

export interface SavedSignatureMeta {
  hasSignature: boolean;
  updatedAt: string | null;
  sizeBytes: number | null;
  width: number | null;
  height: number | null;
}

export interface SaveSignatureResponse extends SavedSignatureMeta {
  originalSizeBytes: number;
  bgRemoved: boolean;
  cropped: boolean;
  resized: boolean;
}

export const EMPTY_SIGNATURE_META: SavedSignatureMeta = {
  hasSignature: false,
  updatedAt: null,
  sizeBytes: null,
  width: null,
  height: null,
};

const listeners = new Set<() => void>();

export function onSavedSignatureChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifySavedSignatureChanged(): void {
  listeners.forEach((fn) => fn());
}

export async function getSavedSignatureMeta(): Promise<SavedSignatureMeta> {
  try {
    const res = await api.get('/users/me/signature/meta');
    if (res?.data && typeof res.data.hasSignature === 'boolean') {
      return res.data as SavedSignatureMeta;
    }
    return EMPTY_SIGNATURE_META;
  } catch {
    return EMPTY_SIGNATURE_META;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca gambar tanda tangan'));
    reader.readAsDataURL(blob);
  });
}

export async function fetchSavedSignatureDataUrl(): Promise<string | null> {
  try {
    const res = await api.get('/users/me/signature', { responseType: 'blob' });
    if (!res?.data) return null;
    if (typeof res.data === 'string') return res.data;
    return await blobToDataUrl(res.data as Blob);
  } catch {
    return null;
  }
}

export async function saveMySignature(params: {
  file?: File;
  dataUrl?: string;
  keepOriginal?: boolean;
}): Promise<SaveSignatureResponse> {
  let result: SaveSignatureResponse;
  if (params.file) {
    const form = new FormData();
    form.append('file', params.file);
    if (params.keepOriginal) form.append('keepOriginal', 'true');
    const res = await api.put('/users/me/signature', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    result = res.data as SaveSignatureResponse;
  } else {
    const res = await api.put('/users/me/signature', {
      dataUrl: params.dataUrl,
      ...(params.keepOriginal ? { keepOriginal: true } : {}),
    });
    result = res.data as SaveSignatureResponse;
  }
  notifySavedSignatureChanged();
  return result;
}

export async function deleteMySignature(): Promise<{ deleted: boolean }> {
  const res = await api.delete('/users/me/signature');
  notifySavedSignatureChanged();
  return res.data as { deleted: boolean };
}

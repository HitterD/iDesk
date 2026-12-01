import { useCallback, useEffect, useState } from 'react';
import {
  EMPTY_SIGNATURE_META,
  fetchSavedSignatureDataUrl,
  getSavedSignatureMeta,
  onSavedSignatureChange,
  type SavedSignatureMeta,
} from '../api/signature.api';

export function useSavedSignature() {
  const [meta, setMeta] = useState<SavedSignatureMeta>(EMPTY_SIGNATURE_META);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchSignature = useCallback(async () => {
    try {
      const nextMeta = await getSavedSignatureMeta();
      const dataUrl = nextMeta.hasSignature ? await fetchSavedSignatureDataUrl() : null;
      setMeta(nextMeta);
      setPreviewUrl(dataUrl);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const nextMeta = await getSavedSignatureMeta();
        const dataUrl = nextMeta.hasSignature ? await fetchSavedSignatureDataUrl() : null;
        if (!active) return;
        setMeta(nextMeta);
        setPreviewUrl(dataUrl);
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    const unsub = onSavedSignatureChange(() => {
      void fetchSignature();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [fetchSignature]);

  return {
    meta,
    hasSignature: meta.hasSignature && Boolean(previewUrl),
    previewUrl,
    loading,
    reload: fetchSignature,
  };
}

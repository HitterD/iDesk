import React from 'react';
import { Crop, Maximize2, Wand2 } from 'lucide-react';
import { formatKb, type CleanedSignaturePreview } from '@/lib/signatureCleanup';

interface SignatureCleanupPreviewProps {
  preview: CleanedSignaturePreview;
  afterCaption?: string;
}

/** Shared Before / After cleanup visual used in both MySignatureSettings and SignaturePicker upload mode. */
export const SignatureCleanupPreview: React.FC<SignatureCleanupPreviewProps> = ({
  preview,
  afterCaption = 'yang akan dipakai',
}) => (
  <div>
    <div className="sig-steps">
      <span>
        <Wand2 aria-hidden="true" />
        {preview.bgRemoved ? 'Latar putih → transparan' : 'Latar transparan siap'}
      </span>
      <span>
        <Crop aria-hidden="true" />
        Dipotong ke area TTD ({preview.width}×{preview.height} px)
      </span>
      <span>
        <Maximize2 aria-hidden="true" />
        Diperkecil maks 600×240
      </span>
    </div>
    <div className="sig-pair mt-2.5">
      <figure>
        <figcaption>
          Sebelum <small className="font-medium">(asli, {formatKb(preview.originalBytes)})</small>
        </figcaption>
        <div className="sig-box bg-[#f4f4f1]">
          <img src={preview.originalDataUrl} alt="Sebelum dirapikan" />
        </div>
      </figure>
      <figure>
        <figcaption>
          Sesudah <small className="font-medium">({afterCaption}, {formatKb(preview.cleanedBytes)})</small>
        </figcaption>
        <div className="sig-box sig-checker">
          <img src={preview.cleanedDataUrl} alt="Sesudah dirapikan" />
        </div>
      </figure>
    </div>
  </div>
);

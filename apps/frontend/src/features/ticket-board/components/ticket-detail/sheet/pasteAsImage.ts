import { toast } from 'sonner';

export const TABLE_OVER_IMAGE_MESSAGE = 'Tabel ditempel dari Excel. Gambar yang ikut tersalin diabaikan.';
export const PASTE_AS_IMAGE_LABEL = 'Tempel sebagai gambar';

export interface PasteAsImageOffer {
    /** Hides the toast: the content the paste produced was changed, sent or replaced. */
    withdraw: () => void;
    /** Whether the offer is still open (not used, withdrawn or closed). */
    readonly open: boolean;
}

/**
 * Toast after a table won over the picture Excel copied with it. The action belongs to that one
 * paste: `stillCurrent` is asked again at click time, and `swap` (undo the table, attach the
 * picture) runs only while the content is exactly what the paste left. Otherwise nothing happens.
 */
export function offerPasteAsImage(stillCurrent: () => boolean, swap: () => void): PasteAsImageOffer {
    let open = true;
    const close = () => { open = false; };
    const id = toast.info(TABLE_OVER_IMAGE_MESSAGE, {
        action: { label: PASTE_AS_IMAGE_LABEL, onClick: () => { if (open && stillCurrent()) swap(); close(); } },
        onDismiss: close,
        onAutoClose: close,
    });
    return {
        withdraw: () => { if (!open) return; close(); if (id !== undefined) toast.dismiss?.(id); },
        get open() { return open; },
    };
}

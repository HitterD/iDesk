import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { CleanupPreview, ImageCompressionPreview } from './storageModel';
import { formatBytes } from './storageModel';

const Facts: React.FC<{ rows: [string, string][] }> = ({ rows }) => (
    <dl className="set-kv">
        {rows.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
    </dl>
);

export const CleanupConfirm: React.FC<{ preview: CleanupPreview | null; busy: boolean; onClose: () => void; onConfirm: () => void }> = ({ preview, busy, onClose, onConfirm }) => {
    const empty = preview ? preview.attachments.count + preview.notes.count + preview.discussions.count === 0 : true;
    return (
        <Dialog open={preview !== null} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Hapus data ini?</DialogTitle>
                    <DialogDescription>Data yang dihapus tidak bisa dikembalikan.</DialogDescription>
                </DialogHeader>
                {preview && (
                    <Facts rows={[
                        ['Lampiran', `${preview.attachments.count} file · ${formatBytes(preview.attachments.sizeBytes)}`],
                        ['Catatan internal', `${preview.notes.count} pesan`],
                        ['Diskusi', `${preview.discussions.count} pesan`],
                    ]} />
                )}
                <DialogFooter>
                    <Button variant="subtle" onClick={onClose}>Batal</Button>
                    <Button variant="danger-solid" onClick={onConfirm} disabled={empty} loading={busy}>Ya, hapus</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export const CompressConfirm: React.FC<{ preview: ImageCompressionPreview | null; days: number; busy: boolean; onClose: () => void; onConfirm: () => void }> = ({ preview, days, busy, onClose, onConfirm }) => (
    <Dialog open={preview !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-md">
            <DialogHeader>
                <DialogTitle>Kompres gambar sekarang?</DialogTitle>
                <DialogDescription>Gambar yang lebih tua dari {days} hari diubah ke WebP. File aslinya diganti.</DialogDescription>
            </DialogHeader>
            {preview && (
                <Facts rows={[
                    ['Gambar', `${preview.eligibleCount} file`],
                    ['Ukuran sekarang', formatBytes(preview.totalSizeBytes)],
                    ['Perkiraan hemat', `± ${formatBytes(preview.estimatedSavingsBytes)}`],
                ]} />
            )}
            <DialogFooter>
                <Button variant="subtle" onClick={onClose}>Batal</Button>
                <Button variant="primary" onClick={onConfirm} disabled={!preview?.eligibleCount} loading={busy}>Kompres</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
);


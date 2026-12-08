import { useRef, type RefObject } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFocusTrap } from '@/hooks/useFocusTrap';

interface Props {
    open: boolean; title: string; saving: boolean;
    canSave?: boolean; hasDiscussionDraft?: boolean;
    onSave: () => void; onDiscard: () => void; onCancel: () => void;
}

/** "Simpan perubahan catatan?" — Simpan / Buang perubahan / Batal (mockup 4a). Esc = Batal. */
export function UnsavedChangesDialog({ open, title, saving, canSave = true, hasDiscussionDraft = false, onSave, onDiscard, onCancel }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const saveRef = useRef<HTMLButtonElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    useFocusTrap(ref, { enabled: open, initialFocus: (canSave ? saveRef : cancelRef) as RefObject<HTMLElement>, onEscape: () => { if (!saving) onCancel(); } });
    if (!open) return null;
    const label = title || 'Catatan tanpa judul';
    const heading = canSave ? 'Simpan perubahan catatan?' : 'Buang draf diskusi?';
    return <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]" onClick={() => { if (!saving) onCancel(); }}>
        <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="note-unsaved-title" aria-describedby="note-unsaved-desc"
            className="w-full max-w-[480px] rounded-2xl bg-[hsl(var(--idesk-surface))] p-5 text-[hsl(var(--idesk-text))] shadow-2xl" onClick={event => event.stopPropagation()}>
            <div className="flex gap-3.5">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                    <AlertTriangle className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0">
                    <h3 id="note-unsaved-title" className="text-base font-semibold">{heading}</h3>
                    <p id="note-unsaved-desc" className="mt-1 text-[13px] text-[hsl(var(--idesk-text-secondary))]">
                        {canSave
                            ? <>Ada perubahan di <b className="text-[hsl(var(--idesk-text))]">{label}</b> yang belum disimpan.{hasDiscussionDraft ? ' Draf pesan di tab Diskusi juga belum dikirim.' : ' Pilih simpan sebelum kembali ke daftar catatan.'}</>
                            : <>Ada draf pesan, lampiran, atau tabel di tab Diskusi untuk <b className="text-[hsl(var(--idesk-text))]">{label}</b> yang belum dikirim.</>}
                    </p>
                </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
                <Button ref={cancelRef} type="button" variant="outline" size="sm" onClick={onCancel} disabled={saving}>Batal</Button>
                <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={onDiscard} disabled={saving}>Buang perubahan</Button>
                {canSave && <Button ref={saveRef} type="button" size="sm" onClick={onSave} disabled={saving}>
                    <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />{saving ? 'Menyimpan…' : 'Simpan'}</Button>}
            </div>
        </div>
    </div>;
}

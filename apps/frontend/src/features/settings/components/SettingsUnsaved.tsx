import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Unsaved-changes tracking for Settings. A form reports whether it has edits that are
 * not saved yet; the page asks before switching tabs, and the browser asks before a
 * refresh or close while anything is unsaved.
 */

interface UnsavedRegistry {
    setDirty: (key: string, dirty: boolean) => void;
}

const UnsavedContext = createContext<UnsavedRegistry | null>(null);

/** Page-side state: which forms are dirty, plus a provider to hand to them. */
export function useUnsavedRegistry() {
    const [dirtyKeys, setDirtyKeys] = useState<ReadonlySet<string>>(() => new Set());
    const setDirty = useCallback((key: string, dirty: boolean) => {
        setDirtyKeys((prev) => {
            if (prev.has(key) === dirty) return prev;
            const next = new Set(prev);
            if (dirty) next.add(key); else next.delete(key);
            return next;
        });
    }, []);
    const clearAll = useCallback(() => setDirtyKeys(new Set()), []);
    const hasUnsaved = dirtyKeys.size > 0;

    useEffect(() => {
        if (!hasUnsaved) return undefined;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [hasUnsaved]);

    const registry = useMemo<UnsavedRegistry>(() => ({ setDirty }), [setDirty]);
    const Provider = useCallback(
        ({ children }: { children: React.ReactNode }) => <UnsavedContext.Provider value={registry}>{children}</UnsavedContext.Provider>,
        [registry],
    );
    return { hasUnsaved, clearAll, Provider };
}

/** Form-side: report this form's dirty state. Safe outside Settings (does nothing). */
export function useReportUnsaved(isDirty: boolean) {
    const registry = useContext(UnsavedContext);
    const key = useId();
    useEffect(() => { registry?.setDirty(key, isDirty); }, [registry, key, isDirty]);
    useEffect(() => () => registry?.setDirty(key, false), [registry, key]);
}

interface SetSaveBarProps {
    isDirty: boolean;
    saving?: boolean;
    onCancel: () => void;
    saveLabel?: string;
    /** Submit the surrounding form (default) or call onSave. */
    onSave?: () => void;
    /** Extra actions that stay visible even without changes (e.g. "Verifikasi koneksi"). */
    left?: React.ReactNode;
}

/** One save pattern for Settings forms: a bar that appears only when there are unsaved changes. */
export const SetSaveBar: React.FC<SetSaveBarProps> = ({ isDirty, saving = false, onCancel, saveLabel = 'Simpan', onSave, left }) => {
    if (!isDirty && !left) return null;
    return (
        <div className={isDirty ? 'set-savebar is-dirty' : 'set-savebar'} role={isDirty ? 'region' : undefined} aria-label={isDirty ? 'Perubahan belum disimpan' : undefined}>
            {left}
            {isDirty && <span className="set-savebar-msg" aria-live="polite">Ada perubahan yang belum disimpan</span>}
            <span className="set-spacer" />
            {isDirty && (
                <>
                    <Button type="button" variant="soft" onClick={onCancel} disabled={saving}>Batal</Button>
                    <Button type={onSave ? 'button' : 'submit'} variant="primary" onClick={onSave} disabled={saving} loading={saving}>{saveLabel}</Button>
                </>
            )}
        </div>
    );
};
